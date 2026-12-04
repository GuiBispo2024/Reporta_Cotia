const { Sequelize } = require('sequelize');
const { databaseConfig } = require('./database');
function createDatabase({ env = process.env, purpose = 'application' } = {}) {
  return new Sequelize(databaseConfig(env, { purpose }));
}
module.exports = { createDatabase };
