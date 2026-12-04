const { createHash } = require('crypto');
const { Readable } = require('stream');
const engine = require('../../storage/legacyMigration');
const adapters = require('../../storage/legacyMigrationAdapters');
const { argumentsFor } = require('../../scripts/migrateLegacyImages');
const clone = value => JSON.parse(JSON.stringify(value));
const target = { databaseFingerprint: 'synthetic', endpoint: 'synthetic', container: 'synthetic' };
const digest = value => createHash('sha256').update(value).digest('hex');
const buffer = Buffer.from('synthetic converted image');
const content = { sha256: digest('original'), outputSha256: digest(buffer), outputBytes: buffer.length, buffer };
const row = () => ({ kind: 'Denuncia', id: 7, fields: { imageUrl: '/uploads/one.jpg', imageUrls: ['/uploads/one.jpg', '/imagens_padrao/obras.svg'] } });
async function scenario(rows = [row()]) {
  const current = new Map(rows.map(item => [`${item.kind}:${item.id}`, clone(item.fields)]));
  const objects = new Map(); let durable;
  const deps = {
    target, prepare: jest.fn().mockResolvedValue(content),
    put: jest.fn(async (entry, bytes) => { if (objects.has(entry.key)) throw Error('exists'); objects.set(entry.key, bytes); }),
    verify: jest.fn(async entry => objects.has(entry.key) && digest(objects.get(entry.key)) === entry.outputSha256),
    compareAndSwap: jest.fn(async (kind, id, before, after) => {
      const key = `${kind}:${id}`, value = current.get(key);
      if (engine.equal(value, after)) return;
      if (!engine.equal(value, before)) throw Error('CONCURRENT_REFERENCE_CHANGE');
      current.set(key, clone(after));
    }),
    save: jest.fn(async manifest => { durable = clone(manifest); })
  };
  const manifest = await engine.plan({ rows, files: [{ path: 'one.jpg' }, { path: 'orphan.webp' }], target, prepare: deps.prepare });
  return { manifest, deps, objects, current, durable: () => durable };
}
test('default dry-run plans associations, preserves defaults and identifies orphan candidates without writes', async () => {
  const { manifest, deps } = await scenario();
  expect(argumentsFor([]).mode).toBe('dry-run');
  expect(manifest.entries).toHaveLength(1);
  expect(manifest.records[0].after.imageUrls[1]).toBe('/imagens_padrao/obras.svg');
  expect(manifest.orphanCandidates).toEqual([{ path: 'orphan.webp' }]);
  expect(manifest.entries[0]).not.toHaveProperty('buffer');
  for (const method of ['put', 'verify', 'compareAndSwap', 'save']) expect(deps[method]).not.toHaveBeenCalled();
});
test('explicit authorization required for apply and rollback', () => {
  expect(() => argumentsFor(['--apply'])).toThrow('EXPLICIT_WRITE_AUTHORIZATION_REQUIRED');
  expect(() => argumentsFor(['--rollback'])).toThrow('EXPLICIT_WRITE_AUTHORIZATION_REQUIRED');
  expect(argumentsFor(['--apply', '--authorize-remote-writes']).authorize).toBe(true);
});
test('successful migration verifies uploaded bytes before CAS and repeated execution creates no duplicates', async () => {
  const { manifest, deps, current } = await scenario();
  await engine.apply(manifest, deps); await engine.apply(manifest, deps);
  expect(deps.put).toHaveBeenCalledTimes(1);
  expect(current.get('Denuncia:7')).toEqual(manifest.records[0].after);
  expect(deps.verify.mock.invocationCallOrder[1]).toBeLessThan(deps.compareAndSwap.mock.invocationCallOrder[0]);
});
test('upload failure leaves references unchanged and preserves prepared key for retry', async () => {
  const { manifest, deps, current, durable } = await scenario();
  deps.put.mockRejectedValue(Error('synthetic'));
  await expect(engine.apply(manifest, deps)).rejects.toThrow('UPLOAD_FAILED');
  expect(current.get('Denuncia:7')).toEqual(row().fields);
  expect(durable().entries[0].key).toBe(manifest.entries[0].key);
});
test('ambiguous upload success is reconciled by hash without a second object', async () => {
  const { manifest, deps, objects } = await scenario();
  deps.put.mockImplementation(async (entry, bytes) => { objects.set(entry.key, bytes); throw Error('response lost'); });
  await engine.apply(manifest, deps); expect(deps.put).toHaveBeenCalledTimes(1);
});
test('database failure leaves a verified object available for resume without another upload', async () => {
  const { manifest, deps, durable } = await scenario();
  const cas = deps.compareAndSwap.getMockImplementation(); deps.compareAndSwap.mockRejectedValueOnce(Error('db unavailable'));
  await expect(engine.apply(manifest, deps)).rejects.toThrow('db unavailable');
  deps.compareAndSwap.mockImplementation(cas);
  await engine.apply(durable(), deps); expect(deps.put).toHaveBeenCalledTimes(1);
});
test('recovery after DB commit but before manifest write reconciles already-updated references', async () => {
  const { manifest, deps, durable } = await scenario();
  const save = deps.save.getMockImplementation();
  deps.save.mockImplementation(async value => { if (value.records[0].status === 'committed') throw Error('disk unavailable'); return save(value); });
  await expect(engine.apply(manifest, deps)).rejects.toThrow('disk unavailable');
  const pending = durable(); expect(pending.records[0].status).toBe('pending');
  deps.save.mockImplementation(save); await engine.apply(pending, deps);
  expect(pending.records[0].status).toBe('committed'); expect(deps.put).toHaveBeenCalledTimes(1);
});
test('concurrent changes are not overwritten; rollback is transactional and idempotent', async () => {
  const { manifest, deps, current } = await scenario(); await engine.apply(manifest, deps);
  current.set('Denuncia:7', { ...row().fields, imageUrl: '/uploads/changed.jpg' });
  await expect(engine.rollback(manifest, deps)).rejects.toThrow('CONCURRENT_REFERENCE_CHANGE');
  current.set('Denuncia:7', clone(manifest.records[0].after));
  await engine.rollback(manifest, deps); await engine.rollback(manifest, deps);
  expect(current.get('Denuncia:7')).toEqual(row().fields);
});
test('invalid paths and missing files block execution, without serializing token-bearing references', async () => {
  const bad = row(); bad.fields.imageUrl = 'https://example.com/uploads/a.jpg?secret=synthetic';
  const { manifest, deps } = await scenario([bad]);
  expect(JSON.stringify(manifest)).not.toContain('secret=');
  await expect(engine.apply(manifest, deps)).rejects.toThrow('BLOCKED');
  const missing = await engine.plan({ rows: [row()], files: [], target, prepare: jest.fn().mockRejectedValue(Error('ENOENT')) });
  expect(missing.records[0].reason).toBe('MISSING_OR_INVALID_LOCAL_IMAGE');
  expect(engine.classify('/uploads/../secret.jpg').type).toBe('invalid');
});
test('already migrated and external images are preserved; avatar and report do not share a new key', async () => {
  const azure = `/media/azure/denuncias/${require('crypto').randomUUID()}.webp`;
  const rows = [row(), { kind: 'User', id: 1, fields: { avatarUrl: '/uploads/one.jpg' } }, { kind: 'User', id: 2, fields: { avatarUrl: azure } }];
  const { manifest } = await scenario(rows); expect(manifest.entries).toHaveLength(2);
  expect(new Set(manifest.entries.map(item => item.key)).size).toBe(2);
  expect(engine.classify('https://images.example.com/a.jpg').type).toBe('external');
  expect(manifest.counts.azure).toBe(1);
});
test('changed source/processor, wrong target or tampered paths reject writes', async () => {
  const { manifest, deps } = await scenario();
  await expect(engine.apply(manifest, { ...deps, target: {} })).rejects.toThrow('MISMATCH');
  deps.prepare.mockResolvedValue({ ...content, sha256: digest('different') });
  await expect(engine.apply(manifest, deps)).rejects.toThrow('SOURCE_OR_PROCESSOR_CHANGED');
  manifest.entries[0].key = '../other.webp';
  await expect(engine.apply(manifest, deps)).rejects.toThrow('INVALID_MANIFEST_ENTRY');
});
test('a different pre-existing blob is never overwritten or attached to records', async () => {
  const { manifest, deps, objects, current } = await scenario();
  objects.set(manifest.entries[0].key, Buffer.from('different object'));
  await expect(engine.apply(manifest, deps)).rejects.toThrow('UPLOAD_FAILED');
  expect(current.get('Denuncia:7')).toEqual(row().fields);
  expect(objects.get(manifest.entries[0].key).toString()).toBe('different object');
});
test('local adapter rejects traversal, tokenized references and symlinked uploads root', async () => {
  const local = adapters.localImages('/synthetic-root');
  for (const name of ['../one.jpg', '/etc/passwd', 'one.jpg?token=x']) await expect(local(name)).rejects.toThrow('UNSAFE_LOCAL_REFERENCE');
  const stat = jest.spyOn(require('fs').promises, 'lstat').mockResolvedValue({ isDirectory: () => true, isSymbolicLink: () => true });
  await expect(local('one.jpg')).rejects.toThrow('UNSAFE_UPLOADS_ROOT'); stat.mockRestore();
});
test('historical receipt references block writes for review and are not classified as orphaned files', async () => {
  const receipt = { kind: 'ReportSubmission', id: 1, auditOnly: true, fields: { imageUrl: '/uploads/one.jpg', imageUrls: [] } };
  const { manifest, deps } = await scenario([receipt]);
  expect(manifest.entries).toHaveLength(0);
  expect(manifest.auditBlocked).toHaveLength(1);
  expect(manifest.orphanCandidates.map(item => item.path)).not.toContain('one.jpg');
  await expect(engine.apply(manifest, deps)).rejects.toThrow('BLOCKED');
});
test('read adapter verifies streaming digest and storage writes reuse the key-aware private adapter', async () => {
  const images = require('../../storage/images'); const storage = adapters.blob();
  const entry = { folder: 'denuncias', key: `denuncias/${require('crypto').randomUUID()}.webp`, ...content };
  const read = jest.spyOn(images, 'read').mockResolvedValue(Readable.from([buffer]));
  const store = jest.spyOn(images, 'store').mockResolvedValue('synthetic');
  expect(await storage.verify(entry)).toBe(true); await storage.put(entry, buffer);
  expect(store).toHaveBeenCalledWith(buffer, 'denuncias', { key: entry.key });
  read.mockResolvedValue(Readable.from([Buffer.from('corrupt')])); expect(await storage.verify(entry)).toBe(false);
  jest.restoreAllMocks();
});
test('repository reads in read-only transaction and updates only image fields with hooks/timestamps disabled', async () => {
  const t = { LOCK: { UPDATE: 'UPDATE' } };
  const Denuncia = { findAll: jest.fn().mockResolvedValue([]), findByPk: jest.fn().mockResolvedValue(row().fields), update: jest.fn() };
  const User = { findAll: jest.fn().mockResolvedValue([]) };
  const sequelize = { getDialect: () => 'postgres', query: jest.fn(), transaction: jest.fn(async (...args) => args.at(-1)(t)) };
  const ReportSubmission = { findAll: jest.fn().mockResolvedValue([{ response: { denuncia: { imageUrl: null, imageUrls: [] } } }]) };
  const repo = adapters.repository({ sequelize, Denuncia, User, ReportSubmission }); await repo.list();
  expect(ReportSubmission.findAll).toHaveBeenCalledWith(expect.objectContaining({ attributes: ['response'], transaction: t }));
  expect(sequelize.query).toHaveBeenCalledWith('SET TRANSACTION READ ONLY', { transaction: t });
  const after = { ...row().fields, imageUrl: '/new' }; await repo.compareAndSwap('Denuncia', 7, row().fields, after);
  expect(Denuncia.update).toHaveBeenCalledWith(after, expect.objectContaining({ transaction: t, hooks: false, individualHooks: false, silent: true }));
  expect(Denuncia.findByPk).toHaveBeenCalledWith(7, expect.objectContaining({ lock: 'UPDATE' }));
});
