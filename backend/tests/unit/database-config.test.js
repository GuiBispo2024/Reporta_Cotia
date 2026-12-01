const { databaseConfig, migrationTestUrl } = require('../../config/database');
const { createDatabase } = require('../../config/createDatabase');
test('supports documented database settings and legacy password alias', () => {
  const config = databaseConfig({ DB_HOST: 'db', DB_PORT: '5544', DB_PASSWORD: 'example', DB_SSL: 'true' });
  expect(config).toMatchObject({ dialect: 'postgres', host: 'db', port: 5544, password: 'example', dialectOptions: { ssl: { require: true } } });
  expect(databaseConfig({ DB_PASS: 'preferred', DB_PASSWORD: 'alias' }).password).toBe('preferred');
  expect(() => databaseConfig({ DB_PORT: 'invalid' })).toThrow('DB_PORT');
  expect(databaseConfig({ NODE_ENV: 'test' })).toMatchObject({ dialect: 'sqlite', storage: ':memory:' });
});

const pooled = 'postgresql://synthetic:p%40ss%3Aword@ep-synthetic-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require';
const direct = pooled.replace('-pooler', '');
test('Neon URI has precedence over legacy fields, decoded credentials and verified TLS', () => {
  const config = databaseConfig({ DATABASE_URL: pooled, DB_HOST: 'localhost', DB_PORT: 'bad', DB_NAME: 'old', DB_PASS: 'old' });
  expect(config).toMatchObject({ dialect: 'postgres', database: 'neondb', username: 'synthetic', password: 'p@ss:word', port: 5432,
    dialectOptions: { ssl: { rejectUnauthorized: true, minVersion: 'TLSv1.2' } }, pool: { min: 0, max: 5 } });
  expect(config.host).toContain('-pooler.');
});
test('migrations use the direct URL while applications always use pooled URL', () => {
  const env = { DATABASE_URL: pooled, DATABASE_URL_DIRECT: direct };
  expect(databaseConfig(env).host).toContain('-pooler.');
  expect(databaseConfig(env, { purpose: 'migration' }).host).not.toContain('-pooler.');
  expect(() => databaseConfig({ DATABASE_URL: pooled }, { purpose: 'migration' })).toThrow('DATABASE_URL_DIRECT');
  expect(databaseConfig({ DATABASE_URL: direct }, { purpose: 'migration' }).host).not.toContain('-pooler.');
  expect(() => databaseConfig({ DATABASE_URL: pooled, DATABASE_URL_DIRECT: direct.replace('/neondb', '/another') }, { purpose: 'migration' })).toThrow('same Neon');
  expect(() => databaseConfig({ DATABASE_URL_DIRECT: direct, DB_HOST: 'localhost' })).toThrow('requires DATABASE_URL');
  expect(() => databaseConfig({ DATABASE_URL: pooled, DATABASE_URL_DIRECT: 'postgres://fixture:fixture@localhost/neondb' }, { purpose: 'migration' })).toThrow('same Neon');
});
test.each([
  { DB_SSL: 'false' }, { DB_SSL_REJECT_UNAUTHORIZED: 'false' }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
  { DATABASE_URL: pooled.replace('require', 'disable') }, { DATABASE_URL: pooled + '&sslmode=disable' },
  { DATABASE_URL: pooled + '&ssl=no-verify' }, { DATABASE_URL: pooled + '&sslrootcert=private-path' },
  { DATABASE_URL: pooled + '&channel_binding=require' }, { DB_SYNC: 'true' }, { DB_SYNC_ALTER: 'true' }
])('rejects TLS downgrade, unsupported URL security and automatic DDL: %j', override => {
  expect(() => databaseConfig({ DATABASE_URL: pooled, ...override })).toThrow();
});
test('local PostgreSQL remains available without TLS; production must be explicit and verified', () => {
  expect(databaseConfig({ DB_HOST: 'localhost', DB_SSL: 'false' }).dialectOptions.ssl).toBe(false);
  expect(databaseConfig({ NODE_ENV: 'production', DATABASE_URL: pooled }).dialectOptions.ssl.rejectUnauthorized).toBe(true);
  expect(() => databaseConfig({ NODE_ENV: 'production' })).toThrow('Production requires');
});
test('test mode discards all remote URLs, pool settings, TLS paths and schema flags', async () => {
  const env = { NODE_ENV: 'test', DATABASE_URL: pooled, DATABASE_URL_DIRECT: direct, DB_PORT: 'invalid', DB_SSL_CA_FILE: 'missing-file', DB_SYNC: 'true', DB_SYNC_ALTER: 'true' };
  expect(databaseConfig(env, { purpose: 'migration' })).toEqual({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const db = createDatabase({ env });
  try { expect(db.getDialect()).toBe('sqlite'); expect(db.options.storage).toBe(':memory:'); }
  finally { await db.close(); }
});
test('Sequelize object construction cannot override TLS through URI query parameters', async () => {
  const db = createDatabase({ env: { DATABASE_URL: pooled } });
  try {
    expect(db.config.dialectOptions.ssl.rejectUnauthorized).toBe(true);
    expect(db.config.host).toContain('neon.tech');
    expect(db.config.password).toBe('p@ss:word');
    expect(db.config.dialectOptions).not.toHaveProperty('connectionString');
  } finally { await db.close(); }
});
test.each([{ DB_POOL_MAX: '0' }, { DB_POOL_MIN: '6', DB_POOL_MAX: '5' }, { DB_POOL_ACQUIRE_MS: '-1' }, { DB_CONNECT_TIMEOUT_MS: 'bad' }])('rejects invalid pool/timeouts %j', env => {
  expect(() => databaseConfig(env)).toThrow();
});
test.each(['not-a-url-secret', 'mysql://user:secret@host/db', 'postgres://user:%zz@host/db'])('invalid URI errors never echo secrets', DATABASE_URL => {
  let error; try { databaseConfig({ DATABASE_URL }); } catch (failure) { error = failure; }
  expect(error).toBeDefined(); expect(error.message).not.toContain(DATABASE_URL); expect(error.message).not.toContain('secret');
});
test('migration tests reject every remote database and non-test local names before connecting', () => {
  expect(() => migrationTestUrl(pooled)).toThrow('disposable local');
  expect(() => migrationTestUrl('postgres://test:fixture@localhost/production')).toThrow();
  expect(() => migrationTestUrl('postgres://test:fixture@localhost/migrations_test?host=remote.neon.tech')).toThrow();
  expect(() => migrationTestUrl('postgres://test:fixture@localhost/migrations_test?database=production')).toThrow();
  expect(migrationTestUrl('postgres://test:fixture@localhost/migrations_test')).toContain('migrations_test');
});
