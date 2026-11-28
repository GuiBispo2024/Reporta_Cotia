const { sequelize } = require('../db/db');
const { DataTypes } = require('sequelize');

module.exports = sequelize.define('PushSubscription', {
  userId: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  token: {
    type: DataTypes.STRING(512),
    allowNull: false,
    unique: true
  },
  platform: {
    type: DataTypes.STRING(16),
    allowNull: false
  },
  preferences: {
    type: DataTypes.JSON,
    allowNull: false,
    defaultValue: {
      reportUpdates: true,
      communityUpdates: true,
      announcements: true
    }
  }
}, {
  tableName: 'PushSubscriptions',
  indexes: [{ fields: ['userId'] }]
});
