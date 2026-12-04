const { DataTypes } = require('sequelize');
const { sequelize } = require('./db/db');
module.exports = Object.fromEntries(Object.entries(require('../queue/schema')(DataTypes))
  .map(([tableName, fields]) => [tableName, sequelize.define(tableName, fields, { tableName })]));
