'use strict';
module.exports = {
  async up(q, D) {
    await q.sequelize.transaction(async transaction => {
      for (const [name, fields] of Object.entries(require('../queue/schema')(D))) {
        await q.createTable(name, { ...fields,
          createdAt: { type: D.DATE, allowNull: false },
          updatedAt: { type: D.DATE, allowNull: false }
        }, { transaction });
      }
      await q.addIndex('DenunciaOutbox', ['publishedAt', 'availableAt'], { transaction });
    });
  },
  async down(q) {
    await q.sequelize.transaction(async transaction => {
      for (const name of ['DenunciaQuarantine', 'DenunciaImageProcessing', 'DenunciaOutbox']) {
        await q.dropTable(name, { transaction });
      }
    });
  }
};
