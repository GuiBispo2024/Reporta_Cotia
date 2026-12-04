const { Sequelize } = require('sequelize');
const { createDatabase } = require('../../config/createDatabase');
// URI constructors can overwrite TLS options; always use the resolved object.
const sequelize = createDatabase();
module.exports = { sequelize, Sequelize };
