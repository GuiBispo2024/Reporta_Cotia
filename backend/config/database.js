const fs = require('node:fs');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
function integer(env, key, fallback, min = 1, max = 2147483647) {
  const value = env[key] === undefined || env[key] === '' ? fallback : Number(env[key]);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${key} must be an integer between ${min} and ${max}.`);
  return value;
}
function parseDatabaseUrl(raw) {
  try {
    const url = new URL(raw);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || !url.pathname.slice(1) || url.hash) throw Error();
    return url;
  } catch { throw new Error('Invalid PostgreSQL connection URL. Check its protocol, host, database and encoded credentials.'); }
}
function resolveDatabaseConfig(env = process.env, { purpose = 'application' } = {}) {
  // Ignore all deployment credentials and file paths before any production validation.
  if (env.NODE_ENV === 'test') return { dialect: 'sqlite', storage: ':memory:', logging: false };
  if (!['application', 'migration'].includes(purpose)) throw new Error('Invalid database connection purpose.');
  if (env.DB_SYNC === 'true' || env.DB_SYNC_ALTER === 'true') throw new Error('Automatic schema synchronization is disabled. Review migrations before applying them explicitly.');
  if (env.DB_DIALECT && env.DB_DIALECT !== 'postgres') throw new Error('Only PostgreSQL is supported outside the isolated test environment.');
  if (env.DATABASE_URL_DIRECT && !env.DATABASE_URL) throw new Error('DATABASE_URL_DIRECT requires DATABASE_URL so the application and migration destinations can be checked together.');
  const raw = purpose === 'migration' ? env.DATABASE_URL_DIRECT || env.DATABASE_URL : env.DATABASE_URL;
  const url = raw ? parseDatabaseUrl(raw) : null;
  const host = url ? url.hostname.replace(/^\[|\]$/g, '') : env.DB_HOST || 'localhost';
  const neon = /(^|\.)neon\.tech$/i.test(host);
  const pooled = neon && host.split('.')[0].endsWith('-pooler');
  if (env.NODE_ENV === 'production' && !url && (!env.DB_HOST || !env.DB_NAME || !env.DB_USER)) throw new Error('Production requires DATABASE_URL or explicit DB_HOST, DB_NAME and DB_USER.');
  if (purpose === 'migration' && pooled) throw new Error('Migrations require a direct endpoint. Configure DATABASE_URL_DIRECT without the Neon pooler.');
  if (url) {
    for (const [key, value] of url.searchParams) {
      if (!['sslmode', 'application_name', 'channel_binding'].includes(key)) throw new Error('Unsupported database URL query parameter. Use the documented DB_* settings.');
      if (key === 'channel_binding' && value !== 'disable') throw new Error('This Sequelize adapter cannot enforce URL channel_binding. Use sslmode=verify-full without channel_binding, or configure a channel-binding-capable adapter separately.');
    }
    for (const key of ['sslmode', 'application_name', 'channel_binding']) if (url.searchParams.getAll(key).length > 1) throw new Error('Duplicate database URL query parameters are not supported.');
  }
  if (env.DB_SSL && !['true', 'false'].includes(env.DB_SSL)) throw new Error('DB_SSL must be true or false.');
  if (env.DB_SSL_REJECT_UNAUTHORIZED && env.DB_SSL_REJECT_UNAUTHORIZED !== 'true') throw new Error('Certificate validation cannot be disabled. Use DB_SSL_CA_FILE for a trusted private CA.');
  const sslmode = url?.searchParams.get('sslmode');
  if (sslmode && !['disable', 'require', 'verify-ca', 'verify-full'].includes(sslmode)) throw new Error('Unsupported sslmode. Use verify-full for remote PostgreSQL.');
  const mandatoryTls = neon || env.NODE_ENV === 'production' || !LOCAL_HOSTS.has(host);
  if (mandatoryTls && (env.DB_SSL === 'false' || sslmode === 'disable')) throw new Error('TLS is required for remote or production PostgreSQL.');
  if ((env.DB_SSL === 'false' && sslmode && sslmode !== 'disable') || (env.DB_SSL === 'true' && sslmode === 'disable')) throw new Error('Conflicting DB_SSL and URL sslmode settings.');
  const tls = mandatoryTls || env.DB_SSL === 'true' || (!!sslmode && sslmode !== 'disable');
  if (tls && env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw new Error('NODE_TLS_REJECT_UNAUTHORIZED=0 is incompatible with verified database TLS.');
  let ca;
  if (env.DB_SSL_CA_FILE) {
    if (!tls) throw new Error('DB_SSL_CA_FILE requires TLS.');
    try { ca = fs.readFileSync(env.DB_SSL_CA_FILE, 'utf8'); } catch { throw new Error('DB_SSL_CA_FILE could not be read.'); }
  }
  const port = integer({ DB_PORT: url ? url.port || '5432' : env.DB_PORT }, 'DB_PORT', 5432, 1, 65535);
  const max = integer(env, 'DB_POOL_MAX', 5, 1, 100), min = integer(env, 'DB_POOL_MIN', 0, 0, 100);
  if (min > max) throw new Error('DB_POOL_MIN cannot exceed DB_POOL_MAX.');
  let database, username, password;
  try {
    database = url ? decodeURIComponent(url.pathname.slice(1)) : env.DB_NAME;
    username = url ? decodeURIComponent(url.username) : env.DB_USER;
    password = url ? decodeURIComponent(url.password) : env.DB_PASS ?? env.DB_PASSWORD;
  } catch { throw new Error('Invalid percent encoding in the PostgreSQL connection URL.'); }
  if (purpose === 'migration' && env.DATABASE_URL && env.DATABASE_URL_DIRECT) {
    const application = parseDatabaseUrl(env.DATABASE_URL);
    if ((neon || /(^|\.)neon\.tech$/i.test(application.hostname))
      && (application.hostname.replace(/-pooler(?=\.)/, '') !== host || decodeURIComponent(application.pathname.slice(1)) !== database)) throw new Error('Application and migration URLs must target the same Neon endpoint and database.');
  }
  return {
    dialect: 'postgres', host, port, database, username, password, logging: false,
    pool: { max, min, acquire: integer(env, 'DB_POOL_ACQUIRE_MS', 60000), idle: integer(env, 'DB_POOL_IDLE_MS', 10000), evict: 1000 },
    dialectOptions: {
      ssl: tls ? { require: true, rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(ca ? { ca } : {}) } : false,
      connectionTimeoutMillis: integer(env, 'DB_CONNECT_TIMEOUT_MS', 15000), keepAlive: true,
      application_name: env.DB_APPLICATION_NAME || url?.searchParams.get('application_name') || 'reporta-cotia'
    }
  };
}
function databaseConfig(env = process.env, options = {}) {
  try { return resolveDatabaseConfig(env, options); }
  catch (failure) {
    // All resolver messages are authored here and never interpolate credentials/URLs.
    const error = new Error(failure.message);
    error.code = 'DB_CONFIG_INVALID';
    throw error;
  }
}
function migrationTestUrl(raw) {
  const url = parseDatabaseUrl(raw);
  if (url.search || !LOCAL_HOSTS.has(url.hostname.replace(/^\[|\]$/g, '')) || !/^(migrations_test|reporta_test_[a-z0-9_]+)$/.test(url.pathname.slice(1))) throw new Error('MIGRATIONS_TEST_URL must target a disposable local test database without query overrides.');
  return url.toString();
}
module.exports = { databaseConfig, migrationTestUrl };
