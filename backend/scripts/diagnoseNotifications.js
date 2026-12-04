// Read-only diagnostics. Never prints credentials, push tokens or report content.
require('dotenv').config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env', quiet: true });
const { sequelize } = require('../models/rel');
const { QueryTypes } = require('sequelize');
async function diagnose(db = sequelize) {
  const tables = await db.getQueryInterface().showAllTables();
  const required = ['PushPreferences', 'PushDevices', 'NotificationEvents', 'NotificationDeliveries'];
  const result = { component: 'push-diagnostics', timestamp: new Date().toISOString(), dialect: db.getDialect(),
    localDatabase: ['localhost', '127.0.0.1', '::1'].includes(db.config.host),
    workerEnabled: process.env.PUSH_DELIVERY_ENABLED === 'true', batchSize: Number(process.env.PUSH_BATCH_SIZE || 20),
    enhancedSecurityTokenPresent: !!process.env.EXPO_ACCESS_TOKEN,
    tables: Object.fromEntries(required.map(table => [table, tables.includes(table)])), migrations: {}, counts: {} };
  if (tables.includes('SequelizeMeta')) {
    const names = await db.query('SELECT name FROM "SequelizeMeta"', { type: QueryTypes.SELECT });
    for (const name of ['202611140001-create-push-outbox.js', '202611290001-add-moderated-location-disclosure.js']) result.migrations[name] = names.some(row => row.name === name);
  }
  for (const table of required.filter(table => tables.includes(table))) {
    result.counts[table] = (await db.query(`SELECT COUNT(*) AS total FROM "${table}"`, { type: QueryTypes.SELECT }))[0].total;
  }
  if (tables.includes('PushDevices')) result.enabledDevices = (await db.query('SELECT COUNT(*) AS total FROM "PushDevices" WHERE "enabled" = true', { type: QueryTypes.SELECT }))[0].total;
  if (tables.includes('NotificationDeliveries')) result.deliveryStates = await db.query('SELECT "status", COUNT(*) AS total FROM "NotificationDeliveries" GROUP BY "status" ORDER BY "status"', { type: QueryTypes.SELECT });
  return result;
}
if (require.main === module) diagnose().then(value => console.log(JSON.stringify(value, null, 2)))
  .catch(() => { console.error(JSON.stringify({ component: 'push-diagnostics', errorCode: 'DATABASE_DIAGNOSTIC_FAILED' })); process.exitCode = 1; })
  .finally(() => sequelize.close());
module.exports = { diagnose };
