const db = require('../../models/rel');
const DenunciaService = require('../../services/DenunciaService');
const { processEvent } = require('../../queue/processing');
beforeAll(async () => {
  if (db.sequelize.getDialect() !== 'sqlite') throw Error('Queue tests require isolated SQLite');
  await db.sequelize.sync({ force: true });
});
beforeEach(async () => {
  jest.restoreAllMocks();
  delete process.env.AZURE_QUEUE_ENABLED;
  for (const model of [db.ReportSubmission, db.DenunciaOutbox, db.DenunciaImageProcessing, db.DenunciaQuarantine, db.Denuncia, db.User]) await model.destroy({ where: {} });
});
afterAll(async () => { delete process.env.AZURE_QUEUE_ENABLED; await db.sequelize.close(); });
test('enabled creation persists moderated report and event atomically without Azure access', async () => {
  process.env.AZURE_QUEUE_ENABLED = 'true';
  const user = await db.User.create({ username: 'queue', email: 'queue@example.com', password: 'hashed' });
  const result = await DenunciaService.create({ titulo: 'Buraco', descricao: 'Rua danificada', localizacao: 'Centro' }, user);
  expect(result.denuncia.status).toBe('pendente');
  const event = (await db.DenunciaOutbox.findOne()).payload;
  expect(event.denunciaId).toBe(result.denuncia.id);
  await processEvent(db, event); await processEvent(db, event);
  expect(await db.DenunciaImageProcessing.count()).toBe(1);
  expect((await db.DenunciaImageProcessing.findOne()).imageCount).toBe(0);
  expect((await result.denuncia.reload()).status).toBe('pendente');
  const fail = jest.spyOn(db.DenunciaOutbox, 'create').mockRejectedValueOnce(new Error('write failure'));
  await expect(DenunciaService.create({ titulo: 'Buraco', descricao: 'Rua danificada', localizacao: 'Centro' }, user)).rejects.toThrow('write failure');
  fail.mockRestore();
  expect(await db.Denuncia.count()).toBe(1);
});

test('current submission transaction preserves idempotency for report, receipt and queue event', async () => {
  process.env.AZURE_QUEUE_ENABLED = 'true';
  const { randomUUID } = require('crypto');
  const submissions = require('../../services/ReportSubmissionService');
  const user = await db.User.create({ username: 'synthetic', email: 'synthetic@example.invalid', password: 'test-only' });
  const input = { titulo: 'Buraco', descricao: 'Via pública', localizacao: 'Rua sintética', latitude: -23.6123456, longitude: -46.9876543 };
  const key = randomUUID();
  const first = await submissions.create(input, [], user, key);
  const repeated = await submissions.create(input, [], user, key);
  expect(repeated.denuncia.id).toBe(first.denuncia.id);
  expect(await db.Denuncia.count()).toBe(1); expect(await db.ReportSubmission.count()).toBe(1); expect(await db.DenunciaOutbox.count()).toBe(1);
  expect(await db.NotificationEvent.count()).toBe(0);
  const event = (await db.DenunciaOutbox.findOne()).payload;
  expect(Object.keys(event).sort()).toEqual(['denunciaId', 'eventId', 'occurredAt', 'type', 'version']);
  expect(JSON.stringify(event)).not.toMatch(/latitude|longitude|localizacao|userId|imageUrl/);
  const original = await db.Denuncia.findByPk(first.denuncia.id);
  expect(Number(original.latitude)).toBe(input.latitude); expect(original.locationDisclosureStatus).toBe('protected');
  const before = await db.Denuncia.count();
  jest.spyOn(db.ReportSubmission, 'create').mockRejectedValueOnce(new Error('receipt failure'));
  await expect(submissions.create(input, [], user, randomUUID())).rejects.toThrow('receipt failure');
  expect(await db.Denuncia.count()).toBe(before); expect(await db.DenunciaOutbox.count()).toBe(1);
});

test('disabled integration creates no queue event and processing never changes report or images', async () => {
  const user = await db.User.create({ username: 'synthetic', email: 'synthetic@example.invalid', password: 'test-only' });
  const result = await DenunciaService.create({ titulo: 'Buraco', descricao: 'Via sintética', localizacao: 'Rua', imageUrls: ['/uploads/a.webp', '/uploads/a.webp'] }, user, { uploadedImages: true });
  expect(await db.DenunciaOutbox.count()).toBe(0);
  const event = require('../../queue/events').created(result.denuncia.id);
  const original = (await result.denuncia.reload()).get({ plain: true });
  await processEvent(db, event); await processEvent(db, event);
  expect((await db.DenunciaImageProcessing.findOne()).imageCount).toBe(1);
  expect((await result.denuncia.reload()).get({ plain: true })).toEqual(original);
  expect(await db.NotificationEvent.count()).toBe(0);
});
