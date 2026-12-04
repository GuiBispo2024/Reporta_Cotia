const request = require('supertest');
const { Readable } = require('stream');
const sharp = require('sharp');
const app = require('../../app');
const { sequelize, Denuncia, User, UserRole, Role } = require('../../models/rel');
const seedAccessControl = require('../../seed/accessControl.seed');
const images = require('../../storage/images');
let owner, other, moderator, png;
const azurePath = '/media/azure/denuncias/12345678-1234-1234-1234-123456789abc.webp';
beforeAll(async () => {
  if (sequelize.getDialect() !== 'sqlite') throw new Error('Only disposable SQLite is allowed');
  await sequelize.sync({ force: true });
  await seedAccessControl();
  async function account(name) {
    await request(app).post('/users').send({ username: name, email: `${name}@example.com`, password: '123456' });
    return (await request(app).post('/users/login').send({ email: `${name}@example.com`, password: '123456' })).body;
  }
  owner = await account('imageowner'); other = await account('imageother'); moderator = await account('imagemoderator');
  const role = await Role.findOne({ where: { name: 'MODERATOR' } });
  await UserRole.create({ userId: moderator.user.id, roleId: role.id });
  png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer();
});
beforeEach(() => jest.spyOn(images, 'read').mockImplementation(async () => Readable.from([png])));
afterEach(() => { jest.restoreAllMocks(); delete process.env.LEGACY_IMAGE_ORIGINS; });
afterAll(() => sequelize.close());
async function report(ref, status = 'pendente') {
  return Denuncia.create({ titulo: 'Teste imagem', descricao: 'Imagem sintética', localizacao: 'Rua exemplo', userId: owner.user.id, status, imageUrl: ref, imageUrls: [ref] });
}
test.each(['pendente', 'rejeitada'])('private %s images require owner or moderator', async status => {
  const row = await report(azurePath, status);
  expect((await request(app).get(azurePath)).status).toBe(404);
  expect((await request(app).get(azurePath).auth(other.token, { type: 'bearer' })).status).toBe(404);
  expect((await request(app).get(azurePath).auth(owner.token, { type: 'bearer' })).status).toBe(200);
  expect((await request(app).get(azurePath).auth(moderator.token, { type: 'bearer' })).status).toBe(200);
  await row.destroy();
});
test('approved image is public, no-store, and becomes private immediately on rejection', async () => {
  const row = await report(azurePath, 'aprovada');
  const response = await request(app).get(azurePath);
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  expect(response.headers.vary).toContain('Authorization');
  await row.update({ status: 'rejeitada' });
  expect((await request(app).get(azurePath)).status).toBe(404);
  await row.destroy();
});
test.each(['/uploads/old_image.png', 'uploads/old_image.png', 'http://localhost:8081/uploads/old_image.png'])('legacy reference %s uses the same authorization', async ref => {
  process.env.LEGACY_IMAGE_ORIGINS = 'http://localhost:8081';
  const row = await report(ref);
  expect((await request(app).get('/uploads/old_image.png')).status).toBe(404);
  expect((await request(app).get('/uploads/old_image.png').auth(owner.token, { type: 'bearer' })).status).toBe(200);
  await row.destroy();
});
test('unreferenced blobs and files are never served', async () => {
  expect((await request(app).get('/uploads/orphan.png')).status).toBe(404);
  expect(images.read).not.toHaveBeenCalled();
});
test('imageUrl-only and collection-only legacy records are readable by the owner', async () => {
  const row = await report('/uploads/single.jpg');
  await row.update({ imageUrls: [] });
  expect((await request(app).get('/uploads/single.jpg').auth(owner.token, { type: 'bearer' })).status).toBe(200);
  await row.update({ imageUrl: null, imageUrls: ['/uploads/second.jpg'] });
  expect((await request(app).get('/uploads/second.jpg').auth(owner.token, { type: 'bearer' })).status).toBe(200);
  await row.destroy();
});
test('removeImages clears both fields and dispatches cleanup', async () => {
  const row = await report(azurePath, 'rejeitada');
  const remove = jest.spyOn(images, 'remove').mockResolvedValue();
  const response = await request(app).put(`/denuncia/${row.id}`).auth(owner.token, { type: 'bearer' }).send({ removeImages: true });
  expect(response.status).toBe(200);
  await row.reload();
  expect(row.imageUrl).toBeNull();
  expect(row.imageUrls).toEqual([]);
  expect(remove).toHaveBeenCalledTimes(1);
  await row.destroy();
});
test('public avatars work and removal revokes the reference', async () => {
  await User.update({ avatarUrl: '/uploads/avatar.png' }, { where: { id: owner.user.id } });
  expect((await request(app).get('/uploads/avatar.png')).status).toBe(200);
  await User.update({ avatarUrl: null }, { where: { id: owner.user.id } });
  expect((await request(app).get('/uploads/avatar.png')).status).toBe(404);
});
test('create, replace, remove and delete preserve contracts and dispatch storage cleanup', async () => {
  let counter = 0;
  jest.spyOn(images, 'store').mockImplementation(async () => `/media/azure/denuncias/00000000-0000-0000-0000-${String(++counter).padStart(12, '0')}.webp`);
  const remove = jest.spyOn(images, 'remove').mockResolvedValue();
  const response = await request(app).post('/denuncia').auth(owner.token, { type: 'bearer' })
    .field('titulo', 'Teste upload').field('descricao', 'Descrição de teste').field('localizacao', 'Rua exemplo')
    .attach('imagens', png, { filename: 'a.png', contentType: 'image/png' })
    .attach('imagens', png, { filename: 'b.png', contentType: 'image/png' });
  expect(response.status).toBe(201);
  const created = response.body.denuncia;
  expect(created.imageUrls).toHaveLength(2);
  expect(created.imageUrl).toBe(created.imageUrls[0]);
  await Denuncia.update({ status: 'rejeitada' }, { where: { id: created.id } });
  const edited = await request(app).put(`/denuncia/${created.id}`).auth(owner.token, { type: 'bearer' })
    .attach('imagens', png, { filename: 'c.png', contentType: 'image/png' });
  expect(edited.status).toBe(200);
  expect(remove).toHaveBeenCalledTimes(2);
  const saved = await Denuncia.findByPk(created.id);
  expect(saved.imageUrls).toHaveLength(1);
  expect(saved.imageUrl).not.toBe(created.imageUrl);
  expect((await request(app).delete(`/denuncia/${created.id}`).auth(owner.token, { type: 'bearer' })).status).toBe(200);
  expect(remove).toHaveBeenCalledTimes(3);
  expect((await request(app).get(saved.imageUrl)).status).toBe(404);
});
test('storage failure returns 503 and creates no report', async () => {
  const AppError = require('../../utils/AppError');
  jest.spyOn(images, 'store').mockRejectedValue(new AppError('Armazenamento indisponível.', 503, 'IMAGE_STORAGE_UNAVAILABLE'));
  const count = await Denuncia.count();
  const response = await request(app).post('/denuncia').auth(owner.token, { type: 'bearer' })
    .field('titulo', 'Teste erro').field('descricao', 'Descrição teste').field('localizacao', 'Rua exemplo')
    .attach('imagens', png, { filename: 'a.png', contentType: 'image/png' });
  expect(response.status).toBe(503);
  expect(await Denuncia.count()).toBe(count);
});

test('failed image upload leaves no report, receipt or Queue event', async () => {
  const { DenunciaOutbox, ReportSubmission } = require('../../models/rel');
  const before = [await Denuncia.count(), await DenunciaOutbox.count(), await ReportSubmission.count()];
  process.env.AZURE_QUEUE_ENABLED = 'true';
  jest.spyOn(images, 'store').mockRejectedValue(new (require('../../utils/AppError'))('Indisponível', 503, 'IMAGE_STORAGE_UNAVAILABLE'));
  try {
    const response = await request(app).post('/denuncia').auth(owner.token, { type: 'bearer' }).set('Idempotency-Key', require('crypto').randomUUID())
      .field('titulo', 'Teste').field('descricao', 'Teste').field('localizacao', 'Rua')
      .attach('imagens', png, { filename: 'a.png', contentType: 'image/png' });
    expect(response.status).toBe(503);
    expect([await Denuncia.count(), await DenunciaOutbox.count(), await ReportSubmission.count()]).toEqual(before);
  } finally { delete process.env.AZURE_QUEUE_ENABLED; }
});

test('late avatar response failure cannot delete an object already committed to the profile', async () => {
  const uri = `/media/azure/perfis/${require('crypto').randomUUID()}.webp`;
  jest.spyOn(images, 'store').mockResolvedValue(uri);
  const remove = jest.spyOn(images, 'remove').mockResolvedValue();
  const repository = require('../../repositories/UserRepository');
  const update = repository.update.bind(repository);
  jest.spyOn(repository, 'update').mockImplementationOnce(async (...args) => {
    const result = await update(...args);
    jest.spyOn(repository, 'findByIdWithAccess').mockRejectedValueOnce(new Error('late read failure'));
    return result;
  });
  const response = await request(app).patch('/users/avatar').auth(owner.token, { type: 'bearer' }).attach('avatar', png, { filename: 'avatar.png', contentType: 'image/png' });
  expect(response.status).toBe(500);
  expect((await User.findByPk(owner.user.id)).avatarUrl).toBe(uri);
  expect(remove).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: uri }));
});

test('queue inventory accepts Blob references; failed receipt compensates upload and rolls back outbox', async () => {
  const { ReportSubmission, DenunciaOutbox, NotificationEvent } = require('../../models/rel');
  const submissions = require('../../services/ReportSubmissionService');
  const { randomUUID } = require('crypto');
  process.env.AZURE_QUEUE_ENABLED = 'true';
  const ref = `/media/azure/denuncias/${randomUUID()}.webp`;
  jest.spyOn(images, 'store').mockResolvedValue(ref);
  const remove = jest.spyOn(images, 'remove').mockResolvedValue();
  const outboxBefore = await DenunciaOutbox.count(), notificationBefore = await NotificationEvent.count();
  const input = { titulo: 'Blob', descricao: 'Imagem sintética', localizacao: 'Rua sintética' };
  const files = [{ buffer: png, mimetype: 'image/png' }];
  try {
    const created = await submissions.create(input, files, owner.user, randomUUID());
    const outbox = await DenunciaOutbox.findOne({ where: { id: (await DenunciaOutbox.findAll()).at(-1).id } });
    await require('../../queue/processing').processEvent(require('../../models/rel'), outbox.payload);
    expect(await require('../../models/rel').DenunciaImageProcessing.count({ where: { denunciaId: created.denuncia.id } })).toBe(1);
    expect(await NotificationEvent.count()).toBe(notificationBefore);
    const count = await Denuncia.count();
    const orphan = `/media/azure/denuncias/${randomUUID()}.webp`;
    images.store.mockResolvedValue(orphan);
    jest.spyOn(ReportSubmission, 'create').mockRejectedValueOnce(new Error('synthetic DB failure'));
    await expect(submissions.create(input, files, owner.user, randomUUID())).rejects.toThrow('synthetic DB failure');
    expect(await Denuncia.count()).toBe(count); expect(await DenunciaOutbox.count()).toBe(outboxBefore + 1);
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ pathname: orphan }));
  } finally { delete process.env.AZURE_QUEUE_ENABLED; }
});

test('cleanup preserves an object still referenced by a committed record', async () => {
  const row = await report(azurePath, 'pendente');
  const remove = jest.spyOn(images, 'remove').mockResolvedValue();
  await require('../../utils/upload').deleteImage(azurePath);
  expect(remove).not.toHaveBeenCalled(); await row.destroy();
  await require('../../utils/upload').deleteImage(azurePath);
  expect(remove).toHaveBeenCalledTimes(1);
});
