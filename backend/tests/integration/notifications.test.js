const request = require('supertest');
const { randomUUID } = require('crypto');
const app = require('../../app');
const { sequelize, Denuncia, PushDevice, PushPreference, PushRevocation, NotificationEvent, NotificationDelivery, AuthSession } = require('../../models/rel');
const service = require('../../services/NotificationService');
const reports = require('../../services/DenunciaService');
const { runBatch } = require('../../notifications/worker');
const { ExpoPushProvider } = require('../../notifications/ExpoPushProvider');
const sessions = require('../../services/SessionService');
describe('Push privado e outbox persistida', () => {
  let owner, other, report, device, provider, time;
  const account = async name => {
    await request(app).post('/users').send({ username: name, email: `${name}@example.com`, password: '123456' });
    const login = await request(app).post('/users/login').send({ email: `${name}@example.com`, password: '123456' });
    const session = await AuthSession.findOne({ where: { userId: login.body.user.id } });
    return { id: login.body.user.id, token: login.body.token, sessionId: session.id };
  };
  const input = () => ({ installationId: randomUUID(), expoPushToken: `ExpoPushToken[${randomUUID()}]`, platform: 'android', consent: true });
  const record = type => sequelize.transaction(tx => service.record(report, type, null, tx));
  const work = now => runBatch({ enabled: true, provider, now: now ?? time, log: jest.fn() });
  beforeAll(async () => { await sequelize.sync({ force: true }); owner = await account('push-owner'); other = await account('push-other'); });
  beforeEach(async () => {
    await AuthSession.update({ revokedAt: null, lastActivityAt: new Date(), expiresAt: new Date(Date.now() + 8 * 3600000) }, { where: { id: owner.sessionId } });
    await NotificationDelivery.destroy({ where: {} }); await NotificationEvent.destroy({ where: {} }); await PushDevice.destroy({ where: {} }); await PushPreference.destroy({ where: {} }); await Denuncia.destroy({ where: {} });
    report = await Denuncia.create({ userId: owner.id, titulo: 'Informação privada', descricao: 'Endereço reservado 123', localizacao: 'Cotia', categoria: 'Outros', status: 'pendente' });
    device = await service.register(owner.id, owner.sessionId, input());
    provider = { send: jest.fn().mockResolvedValue([{ status: 'ok', id: 'ticket-1' }]), receipts: jest.fn().mockResolvedValue({ 'ticket-1': { status: 'ok' } }) };
    time = Date.now() + 1000;
  });
  afterAll(() => sequelize.close());
  test('endpoints exigem sessão e rejeitam proprietário fornecido pelo cliente', async () => {
    await expect(service.register(owner.id, owner.sessionId, { ...input(), expoPushToken: 'invalid' })).rejects.toMatchObject({ statusCode: 400 });
    expect((await request(app).get('/notifications/preferences')).status).toBe(401);
    expect((await request(app).post('/notifications/devices').set('Authorization', `Bearer ${owner.token}`).send({ ...input(), userId: other.id })).status).toBe(400);
    expect((await request(app).patch('/notifications/preferences').set('Authorization', `Bearer ${owner.token}`).set('X-Push-Account', String(other.id)).send({ enabled: false })).status).toBe(409);
    const response = await request(app).get('/notifications/preferences').set('Authorization', `Bearer ${owner.token}`);
    expect(response.status).toBe(200); expect(JSON.stringify(response.body)).not.toMatch(/expoPushToken|installationId|sessionId/);
  });
  test('registro idempotente, rotação e remoção protegida por versão e autoria', async () => {
    const stored = await PushDevice.findByPk(device.id);
    const body = { installationId: stored.installationId, expoPushToken: stored.expoPushToken, platform: 'android', consent: false };
    expect((await service.register(owner.id, owner.sessionId, body)).version).toBe(2);
    const rotated = await service.register(owner.id, owner.sessionId, { ...body, expoPushToken: input().expoPushToken });
    expect(rotated.version).toBe(3);
    await service.removeDevice(other.id, device.id); await service.removeDevice(owner.id, device.id, 1);
    expect(await PushDevice.findByPk(device.id)).not.toBeNull();
    await service.removeDevice(owner.id, device.id, 3); expect((await PushDevice.findByPk(device.id)).enabled).toBe(false);
  });
  test('registro HTTP autenticado confirma aparelho sem expor token e preferências podem ser desativadas', async () => {
    const response = await request(app).post('/notifications/devices').auth(owner.token, { type: 'bearer' }).send(input());
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ enabled: true, platform: 'android', version: 1 });
    expect(response.body).not.toHaveProperty('expoPushToken');
    const preference = await request(app).patch('/notifications/preferences').auth(owner.token, { type: 'bearer' }).send({ enabled: false });
    expect(preference.status).toBe(200); expect(preference.body.enabled).toBe(false);
    expect(preference.body.devices.every(item => !item.enabled)).toBe(true);
  });
  test('troca de conta desativa instalação e cancela entrega antiga', async () => {
    await grant();
    await record('aprovada'); const stored = await PushDevice.findByPk(device.id);
    const moved = await service.register(other.id, other.sessionId, { installationId: stored.installationId, expoPushToken: stored.expoPushToken, platform: 'ios', consent: false });
    expect(moved.enabled).toBe(false); expect((await service.preferences(owner.id)).devices).toHaveLength(0);
    await service.removeDevice(owner.id, device.id); expect(await PushDevice.findByPk(device.id)).not.toBeNull();
    await work(); expect(provider.send).not.toHaveBeenCalled();
  });
  test('quatro transições reais; repetição, motivo e setor não geram eventos', async () => {
    await reports.moderar(report.id, 'rejeitada', 'Corrigir', other.id);
    await reports.moderar(report.id, 'rejeitada', 'Outro motivo', other.id);
    await reports.moderar(report.id, 'aprovada', null, other.id);
    await reports.moderar(report.id, 'aprovada', null, other.id);
    await reports.atualizarResolucao(report.id, 'em_andamento', {}, other.id);
    await reports.atualizarResolucao(report.id, 'em_andamento', { setorResponsavel: 'Defesa Civil' }, other.id);
    await reports.atualizarResolucao(report.id, 'resolvida', {}, other.id);
    expect((await NotificationEvent.findAll()).map(e => e.eventType)).toEqual(['rejeitada', 'aprovada', 'em_andamento', 'resolvida']);
    expect(await NotificationDelivery.count()).toBe(4); expect(provider.send).not.toHaveBeenCalled();
  });
  test('rollback desfaz denúncia e evento; evento por histórico é único', async () => {
    await expect(sequelize.transaction(async tx => { await reports.moderar(report.id, 'aprovada', null, other.id, tx); throw new Error('rollback'); })).rejects.toThrow('rollback');
    expect((await report.reload()).status).toBe('pendente'); expect(await NotificationEvent.count()).toBe(0);
    await reports.moderar(report.id, 'aprovada', null, other.id);
    const event = await NotificationEvent.findOne();
    await sequelize.transaction(tx => service.record(report, 'aprovada', event.historyId, tx));
    expect(await NotificationEvent.count()).toBe(1); expect(await NotificationDelivery.count()).toBe(1);
  });
  test('aceitação e receipt são fases distintas; payload e logs não contêm conteúdo privado', async () => {
    await record('aprovada'); await work();
    expect((await NotificationDelivery.findOne()).status).toBe('accepted');
    expect(provider.send.mock.calls[0][0][0]).toMatchObject({ data: { type: 'report_update' } });
    expect(JSON.stringify(provider.send.mock.calls)).not.toMatch(/Informação privada|Endereço reservado|denunciaId|latitude/);
    await work(time + 15 * 60000); expect((await NotificationDelivery.findOne()).status).toBe('provider_confirmed'); expect(provider.send).toHaveBeenCalledTimes(1);
  });
  test('concorrência usa claim atômico e não repete POST aceito', async () => {
    await record('resolvida'); await Promise.all([work(), work()]); expect(provider.send).toHaveBeenCalledTimes(1);
    await work(); expect(provider.send).toHaveBeenCalledTimes(1);
  });
  test('resposta perdida fica unknown e não é reenviada automaticamente', async () => {
    await record('aprovada'); provider.send.mockRejectedValue(Object.assign(new Error('timeout'), { ambiguous: true }));
    await work(); await work(time + 999999); expect((await NotificationDelivery.findOne()).status).toBe('unknown'); expect(provider.send).toHaveBeenCalledTimes(1);
  });
  test('429 tem backoff e limite de tentativas', async () => {
    await record('aprovada'); provider.send.mockRejectedValue(Object.assign(new Error('rate'), { code: 'HTTP_429', retryable: true }));
    await work(); expect((await NotificationDelivery.findOne()).status).toBe('pending'); await work(); expect(provider.send).toHaveBeenCalledTimes(1);
    for (let i = 1; i < 5; i++) await work(time + i * 3600000);
    expect((await NotificationDelivery.findOne()).status).toBe('failed'); expect(provider.send).toHaveBeenCalledTimes(5);
  });
  test.each(['claimed', 'sending', 'checking'])('reinício recupera lease %s com semântica segura', async status => {
    await record('aprovada');
    await NotificationDelivery.update({ status, leaseId: randomUUID(), leaseUntil: new Date(time - 1), ticketId: 'ticket-1', providerAcceptedAt: new Date(time - 1000) }, { where: {} });
    await work();
    expect(provider.send).toHaveBeenCalledTimes(status === 'claimed' ? 1 : 0);
    expect((await NotificationDelivery.findOne()).status).toBe(status === 'sending' ? 'unknown' : status === 'checking' ? 'provider_confirmed' : 'accepted');
  });
  test('token inválido é desativado sem persistir token em logs', async () => {
    await record('rejeitada'); provider.send.mockResolvedValue([{ status: 'error', code: 'DeviceNotRegistered' }]);
    const log = jest.fn(); await runBatch({ enabled: true, provider, now: time, log });
    expect((await PushDevice.findByPk(device.id)).enabled).toBe(false); expect(JSON.stringify(log.mock.calls)).not.toContain('ExpoPushToken');
  });
  test('receipt de token inválido desativa dispositivo; token rotacionado não recebe entrega antiga', async () => {
    await record('aprovada'); await work(); provider.receipts.mockResolvedValue({ 'ticket-1': { status: 'error', code: 'DeviceNotRegistered' } });
    await work(time + 15 * 60000); expect((await PushDevice.findByPk(device.id)).enabled).toBe(false);
    const saved = await PushDevice.findByPk(device.id);
    await service.register(owner.id, owner.sessionId, { installationId: saved.installationId, expoPushToken: input().expoPushToken, platform: 'android', consent: true });
    await record('resolvida'); await work(time + 16 * 60000);
    await service.register(owner.id, owner.sessionId, { installationId: saved.installationId, expoPushToken: input().expoPushToken, platform: 'android', consent: true });
    await work(time + 32 * 60000); expect((await PushDevice.findByPk(device.id)).enabled).toBe(true);
  });
  test.each(['preference', 'revoked', 'expired'])('%s impede envio e evento continua protegido por autoria', async kind => {
    const event = await record('aprovada');
    await expect(service.resolve(other.id, event.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await service.resolve(owner.id, event.id)).denunciaId).toBe(report.id);
    if (kind === 'preference') await service.setPreferences(owner.id, { enabled: false });
    else await AuthSession.update(kind === 'revoked' ? { revokedAt: new Date() } : { expiresAt: new Date(time - 1) }, { where: { id: owner.sessionId } });
    await work(); expect(provider.send).not.toHaveBeenCalled();
    await AuthSession.update({ revokedAt: null, expiresAt: new Date(Date.now() + 3600000) }, { where: { id: owner.sessionId } });
    await report.destroy(); await expect(service.resolve(owner.id, event.id)).rejects.toMatchObject({ statusCode: 404 });
  });
  test('provider real é bloqueado no ambiente de testes e worker é opt-in', async () => {
    await expect(new ExpoPushProvider().send([])).rejects.toThrow();
    expect(await runBatch({ enabled: false, provider })).toEqual({ enabled: false, processed: 0 }); expect(provider.send).not.toHaveBeenCalled();
  });
  test('refresh da mesma sessão mantém dispositivo; access expirado não interfere no push em segundo plano', async () => {
    const stored = await PushDevice.findByPk(device.id);
    const session = await AuthSession.findByPk(owner.sessionId);
    // No app heartbeat for two hours; access and idle credentials are expired,
    // but no explicit logout has occurred and the absolute session is still valid.
    await session.update({ lastActivityAt: new Date(time - 2 * 3600000) });
    await record('resolvida'); await work();
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect((await PushDevice.findByPk(stored.id)).enabled).toBe(true);
    const user = await require('../../models/rel').User.findByPk(owner.id);
    const login = await sessions.create(user);
    await service.register(owner.id, login.sessionId, { installationId: stored.installationId, expoPushToken: stored.expoPushToken, platform: 'android', consent: true });
    const renewed = await sessions.refresh(login.refreshToken, 'mobile');
    expect(renewed.sessionId).toBe(login.sessionId);
    expect((await PushDevice.findByPk(stored.id)).sessionId).toBe(login.sessionId);
  });
  test.each(['revoked', 'expired', 'version'])('fanout não cria entregas para sessão %s e desativa vínculo antigo', async kind => {
    if (kind === 'version') await AuthSession.update({ tokenVersion: 99 }, { where: { id: owner.sessionId } });
    else await AuthSession.update(kind === 'revoked' ? { revokedAt: new Date() } : { expiresAt: new Date(time - 2000) }, { where: { id: owner.sessionId } });
    try {
      for (const type of ['aprovada', 'rejeitada', 'em_andamento', 'resolvida']) await record(type);
      expect(await NotificationEvent.count()).toBe(4); expect(await NotificationDelivery.count()).toBe(0);
      expect((await PushDevice.findByPk(device.id)).enabled).toBe(false);
      await work(); expect(provider.send).not.toHaveBeenCalled();
    } finally { await AuthSession.update({ tokenVersion: 0 }, { where: { id: owner.sessionId } }); }
  });
  test('logout revoga e desativa atomicamente sem apagar preferências ou dispositivo', async () => {
    await record('aprovada'); await sessions.revoke(owner.sessionId);
    expect((await PushDevice.findByPk(device.id)).enabled).toBe(false);
    expect((await PushPreference.findByPk(owner.id)).enabled).toBe(true);
    expect((await NotificationDelivery.findOne()).status).toBe('canceled');
    await expect(service.register(owner.id, owner.sessionId, input())).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
    await work(); expect(provider.send).not.toHaveBeenCalled();
  });
  test('compensação tardia não desativa registro idêntico mais recente e mantém entrega pendente', async () => {
    const previous = await PushDevice.findByPk(device.id);
    await record('aprovada');
    const body = { installationId: previous.installationId, expoPushToken: previous.expoPushToken, platform: 'android', consent: false };
    const first = await service.register(owner.id, owner.sessionId, body);
    const retry = await service.register(owner.id, owner.sessionId, body);
    await service.removeDevice(owner.id, first.id, first.version);
    expect((await PushDevice.findByPk(retry.id)).enabled).toBe(true);
    expect((await NotificationDelivery.findOne()).deviceVersion).toBe(retry.version);
    await work(); expect(provider.send).toHaveBeenCalledTimes(1);
  });
  test('desativação não apaga registro nem permite reativação silenciosa', async () => {
    const saved = await PushDevice.findByPk(device.id);
    await service.removeDevice(owner.id, device.id, device.version);
    const body = { installationId: saved.installationId, expoPushToken: saved.expoPushToken, platform: 'android', consent: false };
    expect((await service.register(owner.id, owner.sessionId, body)).enabled).toBe(false);
    expect((await service.register(owner.id, owner.sessionId, { ...body, consent: true })).enabled).toBe(true);
  });
  test('nova sessão não herda ativação de sessão revogada, mesmo com registro legado enabled=true', async () => {
    const saved = await PushDevice.findByPk(device.id);
    await AuthSession.update({ revokedAt: new Date() }, { where: { id: owner.sessionId } });
    const login = await sessions.create(await require('../../models/rel').User.findByPk(owner.id));
    const body = { installationId: saved.installationId, expoPushToken: saved.expoPushToken, platform: 'android', consent: false };
    expect((await service.register(owner.id, login.sessionId, body)).enabled).toBe(false);
    expect((await service.register(owner.id, login.sessionId, { ...body, consent: true })).enabled).toBe(true);
  });
  test.each(['end', 'reuse'])('%s desativa dispositivos associados à sessão sem depender do mobile', async kind => {
    const login = await sessions.create(await require('../../models/rel').User.findByPk(owner.id));
    const saved = await PushDevice.findByPk(device.id);
    await service.register(owner.id, login.sessionId, { installationId: saved.installationId, expoPushToken: saved.expoPushToken, platform: 'android', consent: true, revocationKey: require('crypto').randomBytes(32).toString('hex') });
    if (kind === 'end') await sessions.end(login.refreshToken, 'mobile');
    else {
      await sessions.refresh(login.refreshToken, 'mobile');
      await expect(sessions.refresh(login.refreshToken, 'mobile')).rejects.toMatchObject({ code: 'REFRESH_REUSED' });
    }
    expect((await PushDevice.findByPk(device.id)).enabled).toBe(false);
    expect((await PushDevice.findByPk(device.id)).sessionId).toBe(login.sessionId);
  });
  test('reinstalação não herda consentimento e limpeza de sessão preserva registro', async () => {
    const fresh = await service.register(owner.id, owner.sessionId, { ...input(), consent: false });
    expect(fresh.enabled).toBe(false);
    await AuthSession.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: owner.sessionId } });
    await sessions.pruneExpired();
    expect((await PushDevice.findByPk(device.id)).sessionId).toBeNull();
    // Restore the fixture session only in this isolated test database.
    await AuthSession.create({ id: owner.sessionId, userId: owner.id, tokenVersion: 0, client: 'mobile', lastActivityAt: new Date(), expiresAt: new Date(Date.now() + 8 * 3600000) });
  });
  test('receipt continua sendo consultado após logout ou remoção do aparelho sem novo envio', async () => {
    await record('aprovada'); await work();
    await service.removeDevice(owner.id, device.id, device.version);
    await work(time + 15 * 60000);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect(provider.receipts).toHaveBeenCalledWith(['ticket-1']);
    expect((await NotificationDelivery.findOne()).status).toBe('provider_confirmed');
  });
  test('receipt de token antigo não invalida vínculo rotacionado', async () => {
    await record('aprovada'); await work();
    const previous = await PushDevice.findByPk(device.id);
    await service.register(owner.id, owner.sessionId, { installationId: previous.installationId, expoPushToken: input().expoPushToken, platform: 'android', consent: true });
    provider.receipts.mockResolvedValue({ 'ticket-1': { status: 'error', code: 'DeviceNotRegistered' } });
    await work(time + 15 * 60000);
    expect((await PushDevice.findByPk(device.id)).enabled).toBe(true);
    expect((await NotificationDelivery.findOne()).status).toBe('failed');
    expect(provider.send).toHaveBeenCalledTimes(1);
  });
  test.each(['InvalidCredentials', 'MismatchSenderId'])('ticket %s falha sem repetição ou vazamento de credencial', async code => {
    await record('aprovada'); provider.send.mockResolvedValue([{ status: 'error', code }]);
    await work(); await work(time + 3600000);
    expect((await NotificationDelivery.findOne()).lastError).toBe(code);
    expect(provider.send).toHaveBeenCalledTimes(1);
    expect((await PushDevice.findByPk(device.id)).enabled).toBe(true);
  });
  const grant = async () => {
    const saved = await PushDevice.findByPk(device.id);
    const revocationKey = require('crypto').randomBytes(32).toString('hex');
    const body = { installationId: saved.installationId, expoPushToken: saved.expoPushToken, platform: saved.platform, consent: true, revocationKey };
    const registered = await service.register(owner.id, owner.sessionId, body, saved.version);
    return { ...registered, body };
  };
  test.each([16 * 60000, 9 * 3600000, 24 * 3600000])('autorização persistente recebe após %i ms sem renovar acesso à API', async elapsed => {
    await grant();
    await AuthSession.update({ lastActivityAt: new Date(Date.now() - elapsed), expiresAt: new Date(Date.now() - 1) }, { where: { id: owner.sessionId } });
    for (const type of ['aprovada', 'rejeitada', 'em_andamento', 'resolvida']) await record(type);
    expect(await NotificationDelivery.count()).toBe(4);
    await work(time + elapsed); expect(provider.send).toHaveBeenCalledTimes(4);
    const event = await NotificationEvent.findOne();
    expect((await request(app).get(`/notifications/events/${event.id}`).auth(owner.token, { type: 'bearer' })).status).toBe(401);
  });
  test('limpeza preserva autorização; revogação administrativa por sessão de origem ainda funciona', async () => {
    const current = await grant();
    await AuthSession.update({ expiresAt: new Date(Date.now() - 1) }, { where: { id: owner.sessionId } });
    await sessions.pruneExpired();
    try {
      expect((await PushDevice.findByPk(current.id)).sessionId).toBeNull();
      await record('aprovada'); await work(time + 24 * 3600000); expect(provider.send).toHaveBeenCalledTimes(1);
      await sessions.revoke(owner.sessionId);
      expect((await PushDevice.findByPk(current.id)).enabled).toBe(false);
    } finally {
      await AuthSession.create({ id: owner.sessionId, userId: owner.id, tokenVersion: 0, client: 'mobile', lastActivityAt: new Date(), expiresAt: new Date(Date.now() + 8 * 3600000) });
    }
  });
  test('capacidade somente revoga, sem sessão, após limpeza; não concede leitura nem ativação', async () => {
    const current = await grant(); await record('rejeitada');
    expect((await request(app).get('/notifications/preferences').auth(current.body.revocationKey, { type: 'bearer' })).status).toBe(401);
    const response = await request(app).post('/notifications/revoke').send({ installationId: current.body.installationId, revocationKey: current.body.revocationKey });
    expect(response.status).toBe(204);
    expect((await PushDevice.findByPk(current.id)).enabled).toBe(false);
    expect((await NotificationDelivery.findOne()).status).toBe('canceled');
    await work(); expect(provider.send).not.toHaveBeenCalled();
    await expect(service.register(owner.id, owner.sessionId, { ...current.body, consent: false })).rejects.toMatchObject({ code: 'PUSH_GRANT_CHANGED' });
  });
  test('credencial de revogação errada e compensação antiga não afetam uma autorização renovada', async () => {
    const first = await grant(), second = await grant();
    await service.revokeInstallation({ installationId: first.body.installationId, revocationKey: first.body.revocationKey });
    await service.revokeInstallation({ installationId: second.body.installationId, revocationKey: second.body.revocationKey, version: first.version });
    expect((await PushDevice.findByPk(second.id)).enabled).toBe(true);
    await expect(service.register(owner.id, owner.sessionId, first.body, first.version)).rejects.toMatchObject({ code: 'PUSH_GRANT_CHANGED' });
    await expect(service.register(owner.id, owner.sessionId, second.body, first.version)).rejects.toMatchObject({ code: 'PUSH_REGISTRATION_CONFLICT' });
    const stored = await PushDevice.findByPk(second.id);
    expect(stored.revocationKeyHash).not.toBe(second.body.revocationKey);
    expect(await service.preferences(owner.id)).not.toHaveProperty('revocationKeyHash');
  });
  test('alteração de tokenVersion e revogação da sessão bloqueiam autorizações persistentes no worker e no fanout', async () => {
    const current = await grant(); await record('aprovada');
    await require('../../models/rel').User.increment('tokenVersion', { where: { id: owner.id } });
    try { await work(); expect(provider.send).not.toHaveBeenCalled(); expect((await PushDevice.findByPk(current.id)).enabled).toBe(false); }
    finally { await require('../../models/rel').User.update({ tokenVersion: 0 }, { where: { id: owner.id } }); }
    await grant(); await AuthSession.update({ revokedAt: new Date() }, { where: { id: owner.sessionId } });
    await record('resolvida'); expect(await NotificationDelivery.count()).toBe(1);
  });
  test('revogação anterior ao registro impede ativação atrasada, inclusive com consent true', async () => {
    const body = { ...input(), revocationKey: require('crypto').randomBytes(32).toString('hex') };
    await service.revokeInstallation({ installationId: body.installationId, revocationKey: body.revocationKey });
    await expect(service.register(owner.id, owner.sessionId, body, 0)).rejects.toMatchObject({ code: 'PUSH_GRANT_CHANGED' });
    expect(await PushDevice.count({ where: { installationId: body.installationId } })).toBe(0);
  });
  test('desativação global vence ativação pendente de instalação ainda não registrada', async () => {
    const preference = await service.preferences(owner.id);
    const body = { ...input(), revocationKey: require('crypto').randomBytes(32).toString('hex'), expectedPreferenceVersion: preference.version };
    await service.setPreferences(owner.id, { enabled: false });
    await expect(service.register(owner.id, owner.sessionId, body, 0)).rejects.toMatchObject({ code: 'PUSH_PREFERENCE_CHANGED' });
    expect((await service.preferences(owner.id)).enabled).toBe(false);
    expect(await PushDevice.count({ where: { installationId: body.installationId } })).toBe(0);
  });
  test('reinstalação com token Expo reaproveitado exige consentimento e gira a capacidade de revogação', async () => {
    const first = await grant();
    const body = { ...first.body, installationId: randomUUID(), revocationKey: require('crypto').randomBytes(32).toString('hex'), consent: false };
    await expect(service.register(owner.id, owner.sessionId, body, 0)).rejects.toMatchObject({ code: 'PUSH_TOKEN_IN_USE' });
    const next = await service.register(owner.id, owner.sessionId, { ...body, consent: true }, 0);
    await service.revokeInstallation({ installationId: first.body.installationId, revocationKey: first.body.revocationKey });
    expect((await PushDevice.findByPk(next.id)).enabled).toBe(true);
  });
  test('limpeza não apaga evidência de revogação permitindo reativar uma autorização', async () => {
    const current = await grant();
    await AuthSession.update({ revokedAt: new Date(), expiresAt: new Date(Date.now() - 1) }, { where: { id: owner.sessionId } });
    await sessions.pruneExpired();
    try {
      expect((await PushDevice.findByPk(current.id)).enabled).toBe(false);
      await record('resolvida'); await work(time + 24 * 3600000); expect(provider.send).not.toHaveBeenCalled();
    } finally {
      await AuthSession.create({ id: owner.sessionId, userId: owner.id, tokenVersion: 0, client: 'mobile', lastActivityAt: new Date(), expiresAt: new Date(Date.now() + 8 * 3600000) });
    }
  });
  test('troca real de senha desativa autorização persistente e mantém prazos da nova sessão', async () => {
    const fresh = await account('push-password');
    const registered = await service.register(fresh.id, fresh.sessionId, { ...input(), revocationKey: require('crypto').randomBytes(32).toString('hex') });
    const response = await request(app).put('/users/update').auth(fresh.token, { type: 'bearer' }).send({ senhaAtual: '123456', novaSenha: 'nova123456' });
    expect(response.status).toBe(200);
    expect((await PushDevice.findByPk(registered.id)).enabled).toBe(false);
    expect(+new Date(response.body.sessionExpiresAt) - Date.now()).toBeLessThanOrEqual(8 * 3600000);
    expect(+new Date(response.body.idleExpiresAt) - Date.now()).toBeLessThanOrEqual(15 * 60000);
  });
});
