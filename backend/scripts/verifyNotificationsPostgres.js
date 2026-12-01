// Synthetic integration proof with a fake provider, confined to a disposable local DB.
require('dotenv').config({ quiet: true });
const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('crypto');
const { Sequelize } = require('sequelize');
const { databaseConfig } = require('../config/database');
async function main() {
  if (['production', 'test'].includes(process.env.NODE_ENV)) throw Error('Use local development only');
  const options = databaseConfig();
  const admin = process.env.DATABASE_URL ? new Sequelize(process.env.DATABASE_URL, options) : new Sequelize(options);
  const name = `reporta_push_test_${randomBytes(8).toString('hex')}`;
  let created = false, fixture, application;
  try {
    if (admin.getDialect() !== 'postgres' || !['localhost', '127.0.0.1', '::1'].includes(admin.config.host)) throw Error('Local PostgreSQL required');
    await admin.query(`CREATE DATABASE "${name}"`); created = true;
    fixture = new Sequelize({ ...options, ...admin.config, database: name, dialect: 'postgres', logging: false });
    const dir = path.join(__dirname, '../migrations');
    for (const file of fs.readdirSync(dir).filter(file => file.endsWith('.js')).sort()) await require(path.join(dir, file)).up(fixture.getQueryInterface(), Sequelize);
    const source = admin.config;
    delete process.env.DATABASE_URL;
    Object.assign(process.env, { NODE_ENV: 'development', DB_DIALECT: 'postgres', DB_HOST: source.host, DB_PORT: String(source.port || 5432), DB_NAME: name, DB_USER: source.username, DB_PASS: source.password || '', DB_SSL: 'false' });
    const m = require('../models/rel'); application = m.sequelize;
    const push = require('../services/NotificationService'), reports = require('../services/DenunciaService');
    const { runBatch } = require('../notifications/worker');
    const owner = await m.User.create({ username: 'synthetic-push-owner', email: 'push-owner@example.invalid', password: 'test-only' });
    const moderator = await m.User.create({ username: 'synthetic-push-moderator', email: 'push-moderator@example.invalid', password: 'test-only' });
    const session = await m.AuthSession.create({ id: randomUUID(), userId: owner.id, tokenVersion: owner.tokenVersion, client: 'mobile', lastActivityAt: new Date(), expiresAt: new Date(Date.now() + 86400000) });
    const device = await push.register(owner.id, session.id, { installationId: randomUUID(), expoPushToken: `ExpoPushToken[${randomUUID()}]`, platform: 'android', consent: true });
    assert.equal(device.enabled, true); assert.equal((await push.preferences(owner.id)).enabled, true);
    const report = await m.Denuncia.create({ userId: owner.id, titulo: 'Teste sintético', descricao: 'Problema urbano sintético', localizacao: 'Via sintética', status: 'pendente' });
    await assert.rejects(application.transaction(async tx => { await reports.moderar(report.id, 'aprovada', null, moderator.id, tx); throw Error('synthetic rollback'); }));
    assert.equal((await report.reload()).status, 'pendente'); assert.equal(await m.NotificationEvent.count(), 0); assert.equal(await m.NotificationDelivery.count(), 0);
    await reports.moderar(report.id, 'aprovada', null, moderator.id);
    await reports.moderar(report.id, 'aprovada', null, moderator.id);
    assert.equal(await m.NotificationEvent.count(), 1); assert.equal(await m.NotificationDelivery.count(), 1);
    let sends = 0, receipts = 0;
    const provider = { send: async () => { sends++; return [{ status: 'ok', id: 'synthetic-ticket' }]; }, receipts: async () => { receipts++; return { 'synthetic-ticket': { status: 'ok' } }; } };
    const time = Date.now() + 1000, work = now => runBatch({ enabled: true, provider, now, log: () => {} });
    await Promise.all([work(time), work(time)]);
    assert.equal(sends, 1); assert.equal((await m.NotificationDelivery.findOne()).status, 'accepted');
    await push.removeDevice(owner.id, device.id, device.version);
    await work(time + 15 * 60000);
    assert.equal(sends, 1); assert.equal(receipts, 1); assert.equal((await m.NotificationDelivery.findOne()).status, 'provider_confirmed');
    await assert.rejects(push.resolve(moderator.id, (await m.NotificationEvent.findOne()).id));
    console.log('PASS PostgreSQL: all migrations, registration/preferences, transactional rollback, event deduplication, concurrent worker claim, ticket, receipt after device removal, ownership');
  } finally {
    if (application) await application.close();
    if (fixture) await fixture.close();
    if (created && /^reporta_push_test_[a-f0-9]{16}$/.test(name)) { await admin.query(`DROP DATABASE "${name}"`); console.log('Removed only the disposable push verification database created by this script'); }
    await admin.close();
  }
}
main().catch(error => { console.error('Push PostgreSQL verification failed:', error.name, error.name === 'AssertionError' ? error.message : 'Check local database configuration/permissions'); process.exitCode = 1; });
