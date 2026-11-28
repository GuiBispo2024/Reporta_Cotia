'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('PushSubscriptions', {
      id: { type: Sequelize.INTEGER, autoIncrement: true, primaryKey: true, allowNull: false },
      userId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Users', key: 'id' },
        onDelete: 'CASCADE'
      },
      token: { type: Sequelize.STRING(512), allowNull: false },
      platform: { type: Sequelize.STRING(16), allowNull: false },
      preferences: {
        type: Sequelize.JSON,
        allowNull: false,
        defaultValue: { reportUpdates: true, communityUpdates: true, announcements: true }
      },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false }
    });
    await queryInterface.addIndex('PushSubscriptions', ['token'], { unique: true });
    await queryInterface.addIndex('PushSubscriptions', ['userId']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('PushSubscriptions');
  }
};
