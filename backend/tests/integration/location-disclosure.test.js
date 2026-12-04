const request = require('supertest');
const app = require('../../app');
const { sequelize, Denuncia, DenunciaHistorico, User, Role, Permission, NotificationEvent } = require('../../models/rel');
const { locationFingerprint } = require('../../utils/locationDisclosure');
const seedAccessControl = require('../../seed/accessControl.seed');
let owner, citizen, reader, moderator, report;
async function account(name, permissions = []) {
  await request(app).post('/users').send({ username: name, email: `${name}@example.org`, password: '123456' });
  const login = await request(app).post('/users/login').send({ email: `${name}@example.org`, password: '123456' });
  if (permissions.length) {
    const role = await Role.create({ name: `GEO_${name}`, description: 'Testes geográficos' });
    for (const key of permissions) { const [permission] = await Permission.findOrCreate({ where: { key }, defaults: { description: key } }); await role.addPermission(permission); }
    await (await User.findByPk(login.body.user.id)).addRole(role);
  }
  return { id: login.body.user.id, token: login.body.token };
}
const get = (path, user) => user ? request(app).get(path).auth(user.token, { type: 'bearer' }) : request(app).get(path);
const patch = (body, user = moderator) => {
  const call = request(app).patch(`/denuncia/${report.id}/moderar`);
  return (user ? call.auth(user.token, { type: 'bearer' }) : call).send(body);
};
async function decision() {
  const response = await get(`/denuncia/${report.id}`, moderator);
  return { status: 'public_verified', confirmed: true, justification: 'Ponto conferido na via pública, distante de propriedades particulares.', reviewToken: response.body.locationReviewToken };
}
async function verify() { const response = await patch({ locationDisclosure: await decision() }); expect(response.status).toBe(200); return response; }
beforeAll(async () => {
  if (sequelize.getDialect() !== 'sqlite') throw Error('Requires isolated test database');
  await sequelize.sync({ force: true });
  await seedAccessControl();
  owner = await account('geo-owner'); citizen = await account('geo-citizen');
  reader = await account('geo-reader', ['moderation.view']);
  moderator = await account('geo-moderator', ['moderation.view', 'moderation.review', 'denuncia.audit.view', 'dashboard.public.view']);
});
beforeEach(async () => { report = await Denuncia.create({ userId: owner.id, titulo: 'Buraco na via', descricao: 'Problema urbano na pista', localizacao: 'Rua Pública', bairro: 'Centro', categoria: 'Buraco e pavimentação', status: 'aprovada', latitude: -23.6123456, longitude: -46.9876543 }); });
afterEach(async () => { jest.restoreAllMocks(); await Denuncia.destroy({ where: {} }); });
afterAll(() => sequelize.close());

test('verificação efetiva habilita quatro casas em todos os endpoints públicos e revogação restaura duas', async () => {
  expect(report.locationDisclosureStatus).toBe('protected');
  await verify();
  const expected = { latitude: -23.6123, longitude: -46.9877, locationPrecision: 4, locationApproximate: true };
  for (const path of [`/denuncia/${report.id}`, '/denuncia', '/denuncia?page=1', '/denuncia/filter?sort=likes', `/denuncia/public/user/${owner.id}`]) {
    const response = await get(path);
    expect(response.status).toBe(200);
    const value = response.body.id ? response.body : (Array.isArray(response.body) ? response.body : response.body.data).find(row => row.id === report.id);
    expect(value).toMatchObject(expected);
    expect(JSON.stringify(value)).not.toMatch(/locationVerification|locationReviewToken|moderatorId|Ponto conferido|6123456|9876543|Rua Pública/);
  }
  const community = await get('/community');
  expect(community.body.points[0]).toMatchObject(expected);
  expect(community.body.privacy.coordinatePrecision).toBe(4);
  const board = await get('/boards/public/map-points', moderator);
  expect(board.headers['cache-control']).toBe('no-store');
  expect(board.body.points[0]).toMatchObject(expected);
  const columns = await get('/boards/public', moderator);
  expect(columns.body.columns.flatMap(column => column.reports).find(row => row.id === report.id)).toMatchObject(expected);
  expect((await get('/boards/public/heatmap', moderator)).body.privacy).toMatchObject({ coordinatePrecision: 2, minimumReportsPerCell: 3 });
  for (const user of [owner, moderator]) expect(Number((await get(`/denuncia/${report.id}`, user)).body.latitude)).toBe(-23.6123456);
  expect((await patch({ locationDisclosure: { status: 'protected' } })).status).toBe(200);
  expect((await get(`/denuncia/${report.id}`)).body).toMatchObject({ latitude: -23.61, longitude: -46.99, locationPrecision: 2 });
  expect(Number((await report.reload()).latitude)).toBe(-23.6123456);
});

test.each(['visitor', 'owner', 'citizen', 'reader'])('%s não pode alterar a classificação', async kind => {
  const users = { visitor: null, owner, citizen, reader };
  expect((await patch({ locationDisclosure: await decision() }, users[kind])).status).toBe(kind === 'visitor' ? 401 : 403);
  expect((await report.reload()).locationDisclosureStatus).toBe('protected');
});

test('confirmação, justificativa, coordenadas e token atual são obrigatórios', async () => {
  const valid = await decision();
  for (const invalid of [{ ...valid, confirmed: false }, { ...valid, justification: '' }, { ...valid, status: 'unknown' }]) expect((await patch({ locationDisclosure: invalid })).status).toBe(400);
  await report.update({ latitude: -23.7 });
  expect((await patch({ locationDisclosure: valid })).body.code).toBe('LOCATION_REVIEW_STALE');
  await report.update({ latitude: null, longitude: null });
  expect((await patch({ locationDisclosure: await decision() })).body.code).toBe('INVALID_COORDINATES');
});

test('aprovação normal mantém proteção; decisão isolada não gera push e aprovação combinada não duplica eventos', async () => {
  await report.update({ status: 'pendente' });
  expect((await patch({ status: 'aprovada' })).status).toBe(200);
  expect((await report.reload()).locationDisclosureStatus).toBe('protected');
  expect(await NotificationEvent.count({ where: { denunciaId: report.id } })).toBe(1);
  await verify(); await verify();
  expect(await NotificationEvent.count({ where: { denunciaId: report.id } })).toBe(1);
  expect((await DenunciaHistorico.findAll({ where: { denunciaId: report.id } })).filter(row => row.geography)).toHaveLength(1);
  await patch({ locationDisclosure: { status: 'protected' } });
  await report.update({ status: 'pendente' });
  const body = { status: 'aprovada', locationDisclosure: await decision() };
  expect((await patch(body)).status).toBe(200);
  expect((await patch(body)).status).toBe(200);
  expect(await NotificationEvent.count({ where: { denunciaId: report.id } })).toBe(2);
});

test('auditoria identifica coordenadas, responsável e decisão sem aparecer no histórico público/autor', async () => {
  await verify();
  for (const viewer of [null, owner, citizen, reader]) expect((await get(`/denuncia/${report.id}/historico`, viewer)).body).toEqual([]);
  const audit = await get(`/denuncia/${report.id}/historico`, moderator);
  expect(audit.body[0]).toMatchObject({ userId: moderator.id, geography: { event: 'location_disclosure_verified', snapshot: { coordinates: { latitude: '-23.6123456', longitude: '-46.9876543' } } } });
  expect(audit.body[0].motivo).toContain('Ponto conferido');
});

test.each([
  { latitude: -23.7, longitude: -46.9876543 }, { latitude: -23.6123456, longitude: -46.8 }, { latitude: null, longitude: null },
  { localizacao: 'Outra via' }, { bairro: 'Outro bairro' }, { categoria: 'Outros' }, { titulo: 'Outro problema' }, { descricao: 'Outro contexto relevante' }
])('edição efetiva %j revoga a classificação atomicamente', async changes => {
  await verify(); await report.update({ status: 'rejeitada' });
  const response = await request(app).put(`/denuncia/${report.id}`).auth(owner.token, { type: 'bearer' }).send(changes);
  expect(response.status).toBe(200);
  await report.reload();
  expect(report.locationDisclosureStatus).toBe('protected'); expect(report.locationVerification).toBeNull();
  const rows = await DenunciaHistorico.findAll({ where: { denunciaId: report.id } });
  expect(rows.filter(row => row.geography?.event === 'location_disclosure_reset')).toHaveLength(1);
});

test('representação equivalente das coordenadas não invalida verificação', async () => {
  await report.update({ latitude: -23.612345 }); await verify(); await report.update({ status: 'rejeitada' });
  const response = await request(app).put(`/denuncia/${report.id}`).auth(owner.token, { type: 'bearer' }).send({ latitude: '-23.6123450', longitude: '-46.98765430', localizacao: '  Rua   Pública  ' });
  expect(response.status).toBe(200);
  expect((await report.reload()).locationDisclosureStatus).toBe('public_verified');
  expect((await patch({ status: 'aprovada' })).status).toBe(200);
  expect((await get(`/denuncia/${report.id}`)).body.locationPrecision).toBe(4);
});

test('campos administrativos enviados na criação/edição são rejeitados', async () => {
  for (const field of ['locationDisclosureStatus', 'locationVerification', 'locationReviewToken', 'locationDisclosure']) {
    const create = await request(app).post('/denuncia').auth(owner.token, { type: 'bearer' }).send({ titulo: 'Teste', descricao: 'Teste', localizacao: 'Rua', [field]: 'public_verified' });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('ADMIN_LOCATION_FIELDS');
    await report.update({ status: 'rejeitada' });
    expect((await request(app).put(`/denuncia/${report.id}`).auth(owner.token, { type: 'bearer' }).send({ [field]: 'public_verified' })).status).toBe(403);
  }
});

test('nova denúncia começa protegida e decisão inválida não deixa aprovação ou outbox parcial', async () => {
  const created = await request(app).post('/denuncia').auth(owner.token, { type: 'bearer' }).send({ titulo: 'Nova', descricao: 'Novo problema', localizacao: 'Rua pública', latitude: 0, longitude: 0 });
  expect(created.status).toBe(201);
  expect((await Denuncia.findByPk(created.body.denuncia.id)).locationDisclosureStatus).toBe('protected');
  await report.update({ status: 'pendente' });
  expect((await patch({ status: 'aprovada', locationDisclosure: { ...(await decision()), confirmed: false } })).status).toBe(400);
  expect((await report.reload()).status).toBe('pendente');
  expect(await NotificationEvent.count({ where: { denunciaId: report.id } })).toBe(0);
});

test('falha no histórico reverte decisão, aprovação/outbox e revogação automática', async () => {
  await report.update({ status: 'pendente' });
  const valid = await decision();
  const spy = jest.spyOn(DenunciaHistorico, 'create').mockRejectedValue(new Error('audit unavailable'));
  expect((await patch({ status: 'aprovada', locationDisclosure: valid })).status).toBe(500);
  await report.reload(); expect(report.status).toBe('pendente'); expect(report.locationDisclosureStatus).toBe('protected');
  expect(await NotificationEvent.count({ where: { denunciaId: report.id } })).toBe(0);
  spy.mockRestore(); await verify(); await report.update({ status: 'rejeitada' });
  jest.spyOn(DenunciaHistorico, 'create').mockRejectedValue(new Error('reset audit unavailable'));
  expect((await request(app).put(`/denuncia/${report.id}`).auth(owner.token, { type: 'bearer' }).send({ latitude: -23.8, longitude: -46.9 })).status).toBe(500);
  await report.reload(); expect(Number(report.latitude)).toBe(-23.6123456); expect(report.locationDisclosureStatus).toBe('public_verified');
});

test('metadados incompletos ou desatualizados falham conservadoramente mesmo em escrita fora do fluxo', async () => {
  await verify();
  await report.update({ latitude: -23.8 });
  expect((await get(`/denuncia/${report.id}`)).body.locationPrecision).toBe(2);
  await report.update({ locationVerification: { fingerprint: locationFingerprint(report) } });
  expect((await get(`/denuncia/${report.id}`)).body.locationPrecision).toBe(2);
});

test('revisão de censura invalida o contexto verificado sem gerar push', async () => {
  await report.update({ tituloOriginal: 'Título original restaurado', tituloCensurado: true });
  await verify();
  await require('../../services/DenunciaService').revisarCensura(report.id, 'titulo', false, moderator.id);
  await report.reload();
  expect(report.locationDisclosureStatus).toBe('protected');
  expect(report.locationVerification).toBeNull();
  const history = await DenunciaHistorico.findAll({ where: { denunciaId: report.id } });
  expect(history.some(row => row.geography?.source === 'censorship_review')).toBe(true);
  expect(await NotificationEvent.count({ where: { denunciaId: report.id } })).toBe(0);
});

test('decisão geográfica não substitui o histórico de aprovação nos indicadores', async () => {
  await verify();
  await require('../../analytics/process').refreshAnalytics();
  const fact = await require('../../models/rel').AnalyticsFacts.findOne({ where: { denunciaId: report.id } });
  expect(fact.issues).toContain('missing_moderation_history');
  expect(fact.moderationHours).toBeNull();
});
