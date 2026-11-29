const { Sequelize } = require('sequelize');
const fs = require('fs');
const path = require('path');
const migration = require('../../migrations/202611290001-add-moderated-location-disclosure');
test('migration protege registros antigos, impõe estados válidos e permite rollback sem perda de coordenadas', async () => {
  const db = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const qi = db.getQueryInterface();
  try {
    const dir = path.join(__dirname, '../../migrations');
    for (const name of fs.readdirSync(dir).filter(name => name.endsWith('.js') && name < '202611290001').sort()) await require(path.join(dir, name)).up(qi, Sequelize);
    await qi.bulkInsert('Denuncia', [{ titulo: 'Legado', descricao: 'Teste', localizacao: 'Rua', latitude: -23.6123456, longitude: -46.9876543, createdAt: new Date(), updatedAt: new Date() }]);
    await migration.up(qi, Sequelize);
    const [rows] = await db.query('SELECT * FROM "Denuncia"');
    expect(rows[0]).toMatchObject({ locationDisclosureStatus: 'protected', locationVerification: null, latitude: -23.6123456 });
    await expect(db.query('UPDATE "Denuncia" SET "locationDisclosureStatus" = \'invalid\'')).rejects.toThrow();
    await expect(db.query('UPDATE "Denuncia" SET "locationDisclosureStatus" = \'public_verified\'')).rejects.toThrow();
    await migration.down(qi);
    expect((await qi.describeTable('Denuncia')).locationDisclosureStatus).toBeUndefined();
    expect(Number((await db.query('SELECT latitude FROM "Denuncia"'))[0][0].latitude)).toBe(-23.6123456);
    await migration.up(qi, Sequelize);
    expect((await qi.describeTable('Denuncia')).latitude).toBeDefined();
  } finally { await db.close(); }
}, 30000);
