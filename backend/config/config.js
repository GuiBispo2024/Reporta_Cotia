require('dotenv').config({ quiet: true });
const { databaseConfig } = require('./database');
// Resolve only the selected CLI environment, using the shared parser/TLS policy.
for (const mode of ['development', 'test', 'production']) Object.defineProperty(module.exports, mode, {
  enumerable: true, get: () => databaseConfig({ ...process.env, NODE_ENV: mode }, { purpose: 'migration' })
});
