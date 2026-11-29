// Local disposable PostgreSQL verification only. Never migrates the configured app database.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { randomBytes } = require('crypto');
const { Sequelize, QueryTypes } = require('sequelize');
const { databaseConfig } = require('../config/database');
const migration = require('../migrations/202611290001-add-moderated-location-disclosure');

async function main() {
  if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'test') throw Error('Run only against local development PostgreSQL');
  const options = databaseConfig();
  const admin = process.env.DATABASE_URL ? new Sequelize(process.env.DATABASE_URL, options) : new Sequelize(options);
  const name = `reporta_geo_test_${randomBytes(8).toString('hex')}`;
  let created = false, fixtureDb, applicationDb;
  try {
    if (admin.getDialect() !== 'postgres' || !['localhost', '127.0.0.1', '::1'].includes(admin.config.host)) throw Error('Refusing non-local PostgreSQL');
    await admin.query(`CREATE DATABASE "${name}"`); created = true;
    fixtureDb = new Sequelize({ ...options, ...admin.config, database: name, dialect: 'postgres', logging: false, pool: { min: 0, max: 5 } });
    const qi = fixtureDb.getQueryInterface();
    const dir = path.join(__dirname, '../migrations');
    for (const file of fs.readdirSync(dir).filter(file => file.endsWith('.js') && file < '202611290001').sort()) await require(path.join(dir, file)).up(qi, Sequelize);
    await qi.bulkInsert('Denuncia', [{ titulo: 'Fixture de geolocalização', descricao: 'Problema urbano sintético', localizacao: 'Via pública sintética', categoria: 'Outros', latitude: '-23.6123456', longitude: '-46.9876543', status: 'aprovada', createdAt: new Date(), updatedAt: new Date() }]);
    await migration.up(qi, Sequelize);
    const [legacy] = await fixtureDb.query('SELECT * FROM "Denuncia"', { type: QueryTypes.SELECT });
    assert.equal(legacy.locationDisclosureStatus, 'protected'); assert.equal(legacy.locationVerification, null);
    assert.equal(legacy.latitude, '-23.6123456');
    await assert.rejects(fixtureDb.query('UPDATE "Denuncia" SET "locationDisclosureStatus" = \'invalid\''));
    await assert.rejects(fixtureDb.query('UPDATE "Denuncia" SET "locationDisclosureStatus" = \'public_verified\''));
    await migration.down(qi);
    assert.equal((await qi.describeTable('Denuncia')).locationDisclosureStatus, undefined);
    assert.equal((await fixtureDb.query('SELECT latitude FROM "Denuncia"', { type: QueryTypes.SELECT }))[0].latitude, '-23.6123456');
    await migration.up(qi, Sequelize);
    console.log('PASS PostgreSQL: migration up/down/up, legacy protection, CHECK and original DECIMAL values');

    const source = admin.config;
    delete process.env.DATABASE_URL;
    Object.assign(process.env, { NODE_ENV: 'development', DB_DIALECT: 'postgres', DB_HOST: source.host, DB_PORT: String(source.port || 5432), DB_NAME: name, DB_USER: source.username, DB_PASS: source.password || '', DB_SSL: 'false' });
    const models = require('../models/rel'); applicationDb = models.sequelize;
    const reports = require('../services/DenunciaService');
    const repository = require('../repositories/DenunciaRepository');
    const owner = await models.User.create({ username: 'pg-geo-owner', email: 'pg-owner@example.invalid', password: 'test-only-password' });
    const moderator = await models.User.create({ username: 'pg-geo-mod', email: 'pg-mod@example.invalid', password: 'test-only-password' });
    const reviewer = { id: moderator.id, permissions: ['moderation.view', 'moderation.review', 'denuncia.audit.view'] };
    const record = await models.Denuncia.findByPk(legacy.id); await record.update({ userId: owner.id });
    const decision = { status: 'public_verified', confirmed: true, justification: 'Local sintético verificado em via pública para teste.', reviewToken: (await reports.buscarPorId(record.id, reviewer)).locationReviewToken };
    await reports.classificarLocalizacao(record.id, decision, reviewer);
    assert.equal((await reports.buscarPorId(record.id)).locationPrecision, 4);
    assert.equal(Number((await record.reload()).latitude), -23.6123456);
    assert.equal(await models.NotificationEvent.count(), 0);
    await assert.rejects(migration.down(qi), /audit preservation/);
    console.log('PASS PostgreSQL: real service verification exposes four decimals; isolated decision creates no push; audit blocks unsafe rollback');

    await record.update({ status: 'rejeitada' });
    const editing = await applicationDb.transaction();
    let waiting;
    try {
      await repository.findById(record.id, editing);
      waiting = reports.classificarLocalizacao(record.id, decision, reviewer).then(result => ({ result }), error => ({ error }));
      let blocked = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const [state] = await admin.query("SELECT COUNT(*) AS total FROM pg_stat_activity WHERE datname = :name AND wait_event_type = 'Lock'", { replacements: { name }, type: QueryTypes.SELECT });
        if (Number(state.total) > 0) { blocked = true; break; }
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.equal(blocked, true, 'Concurrent reviewer must wait for the edit row lock');
      await reports.atualizar(record.id, { latitude: -23.7, longitude: -46.9876543 }, owner.id, {}, editing);
      await editing.commit();
    } catch (error) { if (!editing.finished) await editing.rollback(); if (waiting) await waiting; throw error; }
    assert.equal((await waiting).error?.code, 'LOCATION_REVIEW_STALE');
    await record.reload(); assert.equal(record.locationDisclosureStatus, 'protected'); assert.equal(record.locationVerification, null);
    console.log('PASS PostgreSQL: concurrent review blocked by row lock, stale token rejected, edit and revocation committed together');
  } finally {
    if (applicationDb) await applicationDb.close();
    if (fixtureDb) await fixtureDb.close();
    if (created) {
      if (!/^reporta_geo_test_[a-f0-9]{16}$/.test(name)) throw Error('Invalid disposable database name');
      await admin.query(`DROP DATABASE "${name}"`);
      console.log('Removed only the disposable verification database created by this script');
    }
    await admin.close();
  }
}
main().catch(error => { console.error('PostgreSQL verification failed:', error.name, error.code || error.original?.code || '', error.name === 'AssertionError' ? error.message : 'See local database permissions/configuration'); process.exitCode = 1; });
