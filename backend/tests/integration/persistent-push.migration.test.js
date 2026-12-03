const { Sequelize, Transaction } = require('sequelize');
const migration = require('../../migrations/202612030001-persistent-push-authorization');
const { randomUUID } = require('crypto');
const { eligible } = require('../../notifications/deviceLifecycle');
test('migration preserva registros legados e altera FK para SET NULL sem promover consentimento', async () => {
  const db = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });
  const qi = db.getQueryInterface(), id = randomUUID(), sessionId = randomUUID();
  try {
    await qi.createTable('AuthSessions', { id: { type: Sequelize.UUID, primaryKey: true }, expiresAt: { type: Sequelize.DATE, allowNull: false } });
    await qi.createTable('PushPreferences', { userId: { type: Sequelize.INTEGER, primaryKey: true }, enabled: { type: Sequelize.BOOLEAN, allowNull: false } });
    await qi.createTable('PushDevices', { id: { type: Sequelize.UUID, primaryKey: true },
      userId: { type: Sequelize.INTEGER, allowNull: false },
      sessionId: { type: Sequelize.UUID, allowNull: false, references: { model: 'AuthSessions', key: 'id' }, onDelete: 'CASCADE' },
      enabled: { type: Sequelize.BOOLEAN, allowNull: false }, version: { type: Sequelize.INTEGER, allowNull: false } });
    await qi.bulkInsert('AuthSessions', [{ id: sessionId, expiresAt: new Date(Date.now() - 1000) }]);
    await qi.bulkInsert('PushPreferences', [{ userId: 1, enabled: true }]);
    await qi.bulkInsert('PushDevices', [{ id, userId: 1, sessionId, enabled: true, version: 7 }]);
    await migration.up(qi, Sequelize);
    const persistentId = randomUUID(), nullableId = randomUUID();
    const authorization = { authorizationSessionId: sessionId, pushTokenVersion: 0, grantedAt: new Date(), revocationKeyHash: 'a'.repeat(64) };
    // Exercise actual inserts and FK behavior, rather than model metadata alone.
    await qi.bulkInsert('PushDevices', [{ id: persistentId, userId: 1, sessionId, enabled: true, version: 2, ...authorization }]);
    await qi.bulkInsert('PushDevices', [{ id: nullableId, userId: 1, sessionId: null, enabled: false, version: 1 }]);
    await qi.bulkDelete('AuthSessions', { expiresAt: { [Sequelize.Op.lte]: new Date() } });
    const [rows] = await db.query('SELECT * FROM "PushDevices"');
    expect(rows).toHaveLength(3);
    const legacy = rows.find(row => row.id === id), persistent = rows.find(row => row.id === persistentId);
    expect(legacy).toMatchObject({ id, sessionId: null, version: 7, pushTokenVersion: null, grantedAt: null, revocationKeyHash: null });
    expect(rows.find(row => row.id === nullableId).sessionId).toBeNull();
    expect(persistent).toMatchObject({ sessionId: null, authorizationSessionId: sessionId, pushTokenVersion: 0, version: 2, revocationKeyHash: authorization.revocationKeyHash });
    expect(new Date(persistent.grantedAt).getTime()).toBe(authorization.grantedAt.getTime());
    // SQLite raw SELECT returns integer booleans; model queries normalize these.
    expect(eligible({ ...persistent, enabled: !!persistent.enabled }, { id: 1, tokenVersion: 0 }, null)).toBe(true);
    expect(eligible({ ...legacy, enabled: !!legacy.enabled }, { id: 1, tokenVersion: 0 }, null)).toBe(false);
    expect((await qi.describeTable('PushDevices')).sessionId.allowNull).toBe(true);
    const [preferences] = await db.query('SELECT * FROM "PushPreferences"');
    expect(preferences[0]).toMatchObject({ userId: 1, enabled: 1, version: 1 });
    const foreignKeys = await db.query('PRAGMA foreign_key_list("PushDevices")', { type: Sequelize.QueryTypes.SELECT });
    expect(foreignKeys.find(key => key.from === 'sessionId').on_delete).toBe('SET NULL');
    expect(foreignKeys.find(key => key.from === 'sessionId').on_update).toBe('CASCADE');
    await expect(migration.down(qi, Sequelize)).rejects.toThrow('reviewed forward migration');
  } finally { await db.close(); }
});

test('PostgreSQL emite DROP NOT NULL explícito e mantém ambas as ações da FK na mesma transação, sem conectar', async () => {
  const db = new Sequelize({ dialect: 'postgres', logging: false });
  const qi = db.getQueryInterface(), transaction = new Transaction(db);
  const queries = [];
  jest.spyOn(db, 'transaction').mockImplementation(async callback => callback(transaction));
  jest.spyOn(db, 'query').mockImplementation(async (sql, options) => { queries.push({ sql, options }); return [[], {}]; });
  jest.spyOn(qi, 'getForeignKeyReferencesForTable').mockResolvedValue([{ columnName: 'sessionId', constraintName: 'PushDevices_sessionId_fkey' }]);
  const connect = jest.spyOn(db.connectionManager, 'getConnection').mockRejectedValue(new Error('No database connections allowed'));
  try {
    await migration.up(qi, Sequelize);
    const nullable = queries.find(query => query.sql === 'ALTER TABLE "PushDevices" ALTER COLUMN "sessionId" DROP NOT NULL;');
    expect(nullable).toBeDefined();
    expect(nullable.options.transaction).toBe(transaction);
    const foreignKey = queries.find(query => /ADD FOREIGN KEY \("sessionId"\)/.test(query.sql));
    expect(foreignKey.sql).toContain('REFERENCES "AuthSessions" ("id") ON DELETE SET NULL ON UPDATE CASCADE');
    expect(queries.every(query => query.options.transaction === transaction)).toBe(true);
    expect(connect).not.toHaveBeenCalled();
  } finally { jest.restoreAllMocks(); await db.close(); }
});
