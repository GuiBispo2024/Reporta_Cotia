const request = require('supertest');
const app = require('../../app');
const { sequelize, Denuncia, User, Role, Permission } = require('../../models/rel');
let owner, other, moderator, approved, pending;
async function account(name) {
  await request(app).post('/users').send({ username: name, email: `${name}@example.org`, password: '123456' });
  const result = await request(app).post('/users/login').send({ email: `${name}@example.org`, password: '123456' });
  return { id: result.body.user.id, token: result.body.token };
}
const get = (path, user) => user ? request(app).get(path).auth(user.token, { type: 'bearer' }) : request(app).get(path);
beforeAll(async () => {
  if (sequelize.getDialect() !== 'sqlite') throw Error('Requires isolated test database');
  await sequelize.sync({ force: true });
  owner = await account('policy-owner'); other = await account('policy-other'); moderator = await account('policy-mod');
  const [moderation] = await Permission.findOrCreate({ where: { key: 'moderation.view' }, defaults: { description: 'Moderação' } });
  const role = await Role.create({ name: 'GEOGRAPHY_MODERATOR', description: 'Teste' });
  await role.addPermission(moderation); await (await User.findByPk(moderator.id)).addRole(role);
  const [publicDashboard] = await Permission.findOrCreate({ where: { key: 'dashboard.public.view' }, defaults: { description: 'Painel público' } });
  await (await Role.findOne({ where: { name: 'CITIZEN' } })).addPermission(publicDashboard);
  const base = { userId: owner.id, titulo: 'Buraco', descricao: 'Na rua', localizacao: 'Rua privada 123', bairro: 'Casa 55', categoria: 'Buraco e pavimentação', latitude: -23.6123456, longitude: -46.9876543 };
  [approved, pending] = await Denuncia.bulkCreate([{ ...base, status: 'aprovada' }, { ...base, status: 'pendente' }, { ...base, status: 'aprovada' }, { ...base, status: 'aprovada' }]);
});
afterAll(() => sequelize.close());
test('autor e moderador preservam originais; visitante e usuário comum recebem somente política pública', async () => {
  for (const viewer of [owner, moderator]) {
    const response = await get(`/denuncia/${approved.id}`, viewer);
    expect(response.status).toBe(200);
    expect(Number(response.body.latitude)).toBe(-23.6123456);
    expect(response.body.localizacao).toBe('Rua privada 123');
    expect(response.body.locationApproximate).not.toBe(true);
  }
  for (const viewer of [undefined, other]) {
    const response = await get(`/denuncia/${approved.id}`, viewer);
    expect(response.body).toMatchObject({ latitude: -23.61, longitude: -46.99, locationApproximate: true, locationPrecision: 2, bairro: '' });
    expect(JSON.stringify(response.body)).not.toMatch(/6123456|9876543|Rua privada|Casa 55/);
    expect((await get(`/denuncia/${pending.id}`, viewer)).status).toBe(404);
  }
  expect(Number((await approved.reload()).latitude)).toBe(-23.6123456);
});
test('listagens, detalhes, comunidade e pontos do board compartilham a mesma projeção', async () => {
  const expected = { latitude: -23.61, longitude: -46.99, locationPrecision: 2, locationApproximate: true };
  for (const path of ['/denuncia', '/denuncia?page=1', '/denuncia/filter?sort=likes', `/denuncia/public/user/${owner.id}`]) {
    const response = await get(path);
    expect(response.status).toBe(200);
    const records = Array.isArray(response.body) ? response.body : response.body.data;
    expect(records.find(row => row.id === approved.id)).toMatchObject(expected);
    expect(records.some(row => row.id === pending.id)).toBe(false);
  }
  const community = await get('/community');
  expect(community.body.points.find(row => row.id === approved.id)).toMatchObject(expected);
  const board = await get('/boards/public/map-points', other);
  expect(board.body.points.find(row => row.id === approved.id)).toMatchObject(expected);
  const heat = await get('/boards/public/heatmap', other);
  expect(heat.body.privacy).toMatchObject({ coordinatePrecision: 2, minimumReportsPerCell: 3 });
  expect(heat.body.cells).toEqual([{ latitude: -23.61, longitude: -46.99, total: 3 }]);
});
test('parâmetros e endpoints alternativos não promovem precisão nem concedem acesso privado', async () => {
  expect((await get(`/denuncia/${approved.id}?precision=4&locationPrecision=7`, other)).body.locationPrecision).toBe(2);
  expect((await get('/community?precision=4')).status).toBe(400);
  for (const path of [`/denuncia/user/${owner.id}`, '/denuncia/moderacao', '/boards/analytics/map-points', '/boards/analytics/export']) {
    expect((await get(path, other)).status).toBe(403);
    expect((await get(path)).status).toBe(401);
  }
  const history = await get(`/denuncia/${approved.id}/historico`, other);
  expect(history.status).toBe(200);
  expect(JSON.stringify(history.body)).not.toMatch(/6123456|9876543/);
});
