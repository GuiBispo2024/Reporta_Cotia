require('dotenv').config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env', quiet: true });
const fs = require('node:fs');
const path = require('node:path');
const { QueryTypes } = require('sequelize');
const { createDatabase } = require('../config/createDatabase');
async function diagnoseDatabase(db, { localOnly = false } = {}) {
  if (db.getDialect() !== 'postgres') throw new Error('Diagnostic requires PostgreSQL.');
  if (localOnly && !['localhost', '127.0.0.1', '::1'].includes(db.config.host)) throw new Error('Local-only diagnostic refuses remote databases.');
  // A dedicated transaction enforces read-only even when the role has write privileges.
  return db.transaction(async transaction => {
    await db.query('SET TRANSACTION READ ONLY', { transaction });
    const stream = transaction.connection?.connection?.stream;
    const required = !!db.options.dialectOptions.ssl;
    if (required && (!stream?.encrypted || !stream.authorized)) throw new Error('TLS verification was not confirmed.');
    const query = sql => db.query(sql, { type: QueryTypes.SELECT, transaction });
    const [identity] = await query("SELECT current_database() AS database, current_schema() AS schema, current_setting('transaction_read_only') AS read_only, current_setting('server_version') AS server_version");
    const [meta] = await query("SELECT to_regclass('public.\"SequelizeMeta\"') AS migration_table");
    const files = fs.readdirSync(path.join(__dirname, '../migrations')).filter(file => file.endsWith('.js')).sort();
    const names = meta.migration_table ? (await query('SELECT name FROM public."SequelizeMeta" ORDER BY name')).map(row => row.name) : [];
    const pending = meta.migration_table ? files.filter(file => !names.includes(file)) : null;
    const unknownCount = names.filter(name => !files.includes(name)).length;
    return {
      component: 'database-diagnostic', timestamp: new Date().toISOString(),
      target: { host: db.config.host, port: db.config.port, ...identity },
      connection: { pooled: /-pooler\./i.test(db.config.host), pool: db.options.pool,
        tls: { required, encrypted: !!stream?.encrypted, certificateVerified: !!stream?.authorized, protocol: stream?.getProtocol?.() || null } },
      migrations: { status: !meta.migration_table ? 'missing_history' : unknownCount ? 'unrecognized_history' : pending.length ? 'pending' : 'up_to_date',
        knownApplied: files.filter(file => names.includes(file)), pending, unknownCount },
      modifiedDatabase: false
    };
  });
}
async function main() {
  let db;
  try {
    const purpose = process.argv.includes('--migrations') ? 'migration' : 'application';
    db = createDatabase({ purpose });
    const report = await diagnoseDatabase(db, { localOnly: process.argv.includes('--local-only') });
    console.log(JSON.stringify({ ...report, purpose }, null, 2));
    if (report.migrations.status !== 'up_to_date') process.exitCode = 2;
  } catch (error) {
    const code = error.original?.code || error.code;
    const category = ['DB_CONFIG_INVALID', '28P01', '3D000', '42501', 'ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN'].includes(code) ? code : 'CONFIGURATION_OR_CONNECTION';
    console.error(JSON.stringify({ component: 'database-diagnostic', errorCode: 'DIAGNOSTIC_FAILED', category, ...(code === 'DB_CONFIG_INVALID' ? { hint: error.message } : {}) }));
    process.exitCode = 1;
  } finally { if (db) await db.close(); }
}
if (require.main === module) void main();
module.exports = { diagnoseDatabase };
