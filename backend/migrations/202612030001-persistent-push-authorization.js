'use strict';
module.exports = {
  async up(qi, S) {
    // No backfill: a legacy enabled flag is not proof of persistent consent.
    await qi.sequelize.transaction(async transaction => {
      const options = { transaction };
      await qi.addColumn('PushPreferences', 'version', { type: S.INTEGER, allowNull: false, defaultValue: 1 }, options);
      await qi.createTable('PushRevocations', {
        keyHash: { type: S.STRING(64), primaryKey: true, allowNull: false },
        installationId: { type: S.UUID, allowNull: false }, revokedAt: { type: S.DATE, allowNull: true },
        expiresAt: { type: S.DATE, allowNull: false }, createdAt: { type: S.DATE, allowNull: false }, updatedAt: { type: S.DATE, allowNull: false }
      }, options);
      await qi.addIndex('PushRevocations', ['expiresAt'], { transaction });
      await qi.addColumn('PushDevices', 'authorizationSessionId', { type: S.UUID, allowNull: true }, options);
      await qi.addColumn('PushDevices', 'pushTokenVersion', { type: S.INTEGER, allowNull: true }, options);
      await qi.addColumn('PushDevices', 'grantedAt', { type: S.DATE, allowNull: true }, options);
      await qi.addColumn('PushDevices', 'revocationKeyHash', { type: S.STRING(64), allowNull: true }, options);
      if (qi.sequelize.getDialect() !== 'sqlite') {
        const constraints = await qi.getForeignKeyReferencesForTable('PushDevices', options);
        for (const ref of constraints.filter(ref => ref.columnName === 'sessionId')) await qi.removeConstraint('PushDevices', ref.constraintName, options);
      }
      await qi.changeColumn('PushDevices', 'sessionId', { type: S.UUID, allowNull: true,
        references: { model: 'AuthSessions', key: 'id' }, onDelete: 'SET NULL', onUpdate: 'CASCADE' }, options);
      if (qi.sequelize.getDialect() === 'postgres') {
        // Sequelize 6 skips DROP NOT NULL when changeColumn includes REFERENCES.
        // SET NULL on the FK does not remove the column's NOT NULL constraint.
        await qi.sequelize.query('ALTER TABLE "PushDevices" ALTER COLUMN "sessionId" DROP NOT NULL;', options);
      }
      await qi.addIndex('PushDevices', ['authorizationSessionId'], { name: 'push_devices_authorization_session', transaction });
    });
  },
  async down() {
    // Restoring CASCADE/NOT NULL would delete authorizations or fail after pruning.
    throw new Error('Persistent push authorization requires a reviewed forward migration to roll back safely.');
  }
};
