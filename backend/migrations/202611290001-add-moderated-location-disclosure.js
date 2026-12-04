'use strict';
const CONSTRAINT = 'denuncia_location_disclosure_valid';
module.exports = {
  async up(qi, S) {
    await qi.sequelize.transaction(async transaction => {
      await qi.addColumn('Denuncia', 'locationDisclosureStatus', { type: S.STRING(32), allowNull: false, defaultValue: 'protected' }, { transaction });
      await qi.addColumn('Denuncia', 'locationVerification', { type: S.JSON, allowNull: true }, { transaction });
      await qi.addColumn('DenunciaHistoricos', 'geography', { type: S.JSON, allowNull: true }, { transaction });
      await qi.addConstraint('Denuncia', { fields: ['locationDisclosureStatus', 'locationVerification'], name: CONSTRAINT, type: 'check', transaction,
        where: S.literal('("locationDisclosureStatus" = \'protected\' AND "locationVerification" IS NULL) OR ("locationDisclosureStatus" = \'public_verified\' AND "locationVerification" IS NOT NULL)') });
    });
  },
  async down(qi) {
    // Dropping the private audit marker after use would make old code treat the
    // administrative reasons as ordinary public moderation history.
    const [rows] = await qi.sequelize.query('SELECT COUNT(*) AS total FROM "DenunciaHistoricos" WHERE "geography" IS NOT NULL');
    if (Number(rows[0].total) > 0) throw new Error('Rollback requires a coordinated audit preservation plan: geographic decisions already exist.');
    await qi.removeConstraint('Denuncia', CONSTRAINT);
    await qi.removeColumn('DenunciaHistoricos', 'geography');
    await qi.removeColumn('Denuncia', 'locationVerification');
    await qi.removeColumn('Denuncia', 'locationDisclosureStatus');
  }
};
