const { created, parse, enabled } = require('../../queue/events');
const { publishOne, consume, processEvent } = require('../../queue/processing');
function mocks() {
  const tx = { LOCK: { UPDATE: 'UPDATE' } };
  const row = { payload: created(1), attempts: 0, update: jest.fn().mockResolvedValue() };
  const db = {
    sequelize: { transaction: jest.fn(fn => fn(tx)) },
    DenunciaOutbox: { findOne: jest.fn().mockResolvedValue(row) },
    Denuncia: { findByPk: jest.fn().mockResolvedValue({ imageUrls: ['/uploads/a.webp', '/uploads/b.webp'], status: 'pendente' }) },
    DenunciaImageProcessing: { findByPk: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue() },
    DenunciaQuarantine: { findOrCreate: jest.fn().mockResolvedValue() }
  };
  const queue = { sendMessage: jest.fn().mockResolvedValue(), deleteMessage: jest.fn().mockResolvedValue(), updateMessage: jest.fn().mockResolvedValue() };
  const message = { messageId: 'm1', popReceipt: 'receipt', dequeueCount: 1, messageText: JSON.stringify(row.payload) };
  return { db, queue, message, row };
}
afterEach(() => { delete process.env.AZURE_QUEUE_ENABLED; });
test('event version, identity, no personal data and strict validation', () => {
  const e = created(1); expect(parse(JSON.stringify(e))).toEqual(e);
  expect(created(1).eventId).not.toBe(e.eventId);
  for (const invalid of [{ ...e, version: 2 }, { ...e, image: 'base64' }, { ...e, denunciaId: -1 }, { ...e, occurredAt: 'bad' }, null]) {
    expect(() => parse(JSON.stringify(invalid))).toThrow();
  }
});
test('disabled creates no Azure client', () => {
  process.env.AZURE_QUEUE_ENABLED = 'false';
  expect(enabled()).toBe(false); expect(require('../../queue/client').client()).toBeNull();
});
test('test environment cannot instantiate a real Azure transport even with production flag enabled', () => {
  process.env.AZURE_QUEUE_ENABLED = 'true';
  expect(() => require('../../queue/client').client()).toThrow('AZURE_QUEUE_TEST_NETWORK_DISABLED');
});
test('publisher claim uses row locking and skipLocked; uncertain commit permits safe redelivery', async () => {
  const { db, queue, row } = mocks();
  row.update.mockRejectedValueOnce(new Error('commit unavailable'));
  await expect(publishOne(db, queue)).rejects.toThrow('commit unavailable');
  expect(db.DenunciaOutbox.findOne).toHaveBeenCalledWith(expect.objectContaining({ lock: 'UPDATE', skipLocked: true, transaction: expect.anything() }));
  await publishOne(db, queue);
  expect(queue.sendMessage).toHaveBeenCalledTimes(2);
  expect(JSON.parse(queue.sendMessage.mock.calls[0][0]).eventId).toBe(JSON.parse(queue.sendMessage.mock.calls[1][0]).eventId);
});
test('publish persisted event with unlimited TTL then mark published', async () => {
  const { db, queue, row } = mocks();
  expect(await publishOne(db, queue)).toBe(true);
  expect(queue.sendMessage).toHaveBeenCalledWith(JSON.stringify(row.payload), { messageTimeToLive: -1 });
  expect(row.update).toHaveBeenCalledWith({ publishedAt: expect.any(Date) }, expect.anything());
});
test('queue unavailable retains outbox and backs off; later publication succeeds', async () => {
  const { db, queue, row } = mocks(); queue.sendMessage.mockRejectedValueOnce(new Error('offline'));
  expect(await publishOne(db, queue)).toBe(false);
  expect(row.update).toHaveBeenCalledWith({ attempts: 1, availableAt: expect.any(Date) }, expect.anything());
  expect(await publishOne(db, queue)).toBe(true);
});
test('successful inventory persists count before ack', async () => {
  const { db, queue, message } = mocks();
  expect(await consume(db, queue, message)).toBe('completed');
  expect(db.DenunciaImageProcessing.create).toHaveBeenCalledWith(expect.objectContaining({ imageCount: 2, status: 'inventoried' }), expect.anything());
  expect(db.DenunciaImageProcessing.create.mock.invocationCallOrder[0]).toBeLessThan(queue.deleteMessage.mock.invocationCallOrder[0]);
});
test('duplicate delivery acknowledges without duplicate effects', async () => {
  const { db, queue, message } = mocks(); db.DenunciaImageProcessing.findByPk.mockResolvedValue({});
  await consume(db, queue, message); expect(db.DenunciaImageProcessing.create).not.toHaveBeenCalled(); expect(queue.deleteMessage).toHaveBeenCalled();
});
test('temporary failure retries without deleting', async () => {
  const { db, queue, message } = mocks(); db.Denuncia.findByPk.mockRejectedValue(new Error('offline'));
  expect(await consume(db, queue, message)).toBe('retry'); expect(queue.updateMessage).toHaveBeenCalled(); expect(queue.deleteMessage).not.toHaveBeenCalled();
});
test.each(['invalid', 'missing', 'exhausted'])('%s failure quarantines before ack', async kind => {
  const { db, queue, message } = mocks();
  if (kind === 'invalid') message.messageText = 'personal untrusted text';
  if (kind === 'missing') db.Denuncia.findByPk.mockResolvedValue(null);
  if (kind === 'exhausted') { message.dequeueCount = 5; db.Denuncia.findByPk.mockRejectedValue(new Error('offline')); }
  expect(await consume(db, queue, message)).toBe('quarantined');
  const defaults = db.DenunciaQuarantine.findOrCreate.mock.calls[0][0].defaults;
  expect(JSON.stringify(defaults)).not.toContain('personal untrusted text');
  expect(db.DenunciaQuarantine.findOrCreate.mock.invocationCallOrder[0]).toBeLessThan(queue.deleteMessage.mock.invocationCallOrder[0]);
});
test('failed quarantine never acknowledges', async () => {
  const { db, queue, message } = mocks(); message.messageText = '{}'; db.DenunciaQuarantine.findOrCreate.mockRejectedValue(new Error('offline'));
  await expect(consume(db, queue, message)).rejects.toThrow(); expect(queue.deleteMessage).not.toHaveBeenCalled();
});
test('failed ack can be redelivered idempotently', async () => {
  const { db, queue, message } = mocks(); queue.deleteMessage.mockRejectedValueOnce(new Error('offline'));
  await expect(consume(db, queue, message)).rejects.toThrow();
  db.DenunciaImageProcessing.findByPk.mockResolvedValue({}); await consume(db, queue, message);
  expect(db.DenunciaImageProcessing.create).toHaveBeenCalledTimes(1);
});
test('new event identity permits deliberate reprocessing', async () => {
  const { db } = mocks(); await processEvent(db, created(1)); await processEvent(db, created(1));
  expect(db.DenunciaImageProcessing.create).toHaveBeenCalledTimes(2);
});
