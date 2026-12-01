const { diagnoseDatabase } = require('../../scripts/diagnoseDatabase');
function fixture({ meta = true } = {}) {
  const files = require('fs').readdirSync(require('path').join(__dirname, '../../migrations')).filter(file => file.endsWith('.js'));
  const transaction = { connection: { connection: { stream: { encrypted: true, authorized: true, getProtocol: () => 'TLSv1.3' } } } };
  const db = {
    getDialect: () => 'postgres', config: { host: 'ep-fixture-pooler.example.neon.tech', port: 5432, password: 'synthetic-secret' },
    options: { dialectOptions: { ssl: { rejectUnauthorized: true } }, pool: { min: 0, max: 5 } },
    transaction: callback => callback(transaction),
    query: jest.fn(async sql => sql === 'SET TRANSACTION READ ONLY' ? [] : sql.includes('current_database') ? [{ database: 'synthetic', schema: 'public', read_only: 'on' }]
      : sql.includes('to_regclass') ? [{ migration_table: meta ? 'SequelizeMeta' : null }] : files.map(name => ({ name })))
  };
  return { db, transaction };
}
test('diagnosis uses one read-only transaction, no DDL/DML, and never emits passwords', async () => {
  const { db, transaction } = fixture();
  const value = await diagnoseDatabase(db);
  expect(db.query.mock.calls[0][0]).toBe('SET TRANSACTION READ ONLY');
  expect(db.query.mock.calls.every(([sql, options]) => options.transaction === transaction && /^(SELECT|SET TRANSACTION READ ONLY)/.test(sql))).toBe(true);
  expect(value.migrations.status).toBe('up_to_date');
  expect(value.target.read_only).toBe('on');
  expect(JSON.stringify(value)).not.toMatch(/synthetic-secret|"password":/);
});
test('missing metadata is reported without creating SequelizeMeta or marking all migrations pending', async () => {
  const { db } = fixture({ meta: false });
  expect((await diagnoseDatabase(db)).migrations).toMatchObject({ status: 'missing_history', pending: null });
  expect(db.query).toHaveBeenCalledTimes(3);
});
test('local-only guard refuses remote hosts before opening any connection', async () => {
  const { db } = fixture();
  db.transaction = jest.fn();
  await expect(diagnoseDatabase(db, { localOnly: true })).rejects.toThrow('refuses remote');
  expect(db.transaction).not.toHaveBeenCalled();
});
test('required TLS must also be confirmed by the actual driver stream', async () => {
  const { db, transaction } = fixture(); transaction.connection.connection.stream.authorized = false;
  await expect(diagnoseDatabase(db)).rejects.toThrow('TLS verification');
});
