const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const engine = require('../storage/legacyMigration');
function argumentsFor(args) {
  const options = { mode: 'dry-run', authorize: false, manifest: path.resolve(__dirname, '../../.local/legacy-images/manifest.json') };
  let mode;
  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (['--dry-run', '--apply', '--rollback', '--verify'].includes(value)) {
      if (mode) throw Error('CHOOSE_ONE_MODE'); mode = value.slice(2); options.mode = mode;
    } else if (value === '--authorize-remote-writes') options.authorize = true;
    else if (value === '--manifest' && args[index + 1] && !args[index + 1].startsWith('--')) options.manifest = path.resolve(args[++index]);
    else throw Error('INVALID_ARGUMENTS');
  }
  if (['apply', 'rollback'].includes(options.mode) && !options.authorize) throw Error('EXPLICIT_WRITE_AUTHORIZATION_REQUIRED');
  if (options.authorize && !['apply', 'rollback'].includes(options.mode)) throw Error('WRITE_FLAG_REQUIRES_WRITE_MODE');
  return options;
}
function saveManifest(file, manifest) {
  const temporary = `${file}.tmp-${randomUUID()}`;
  const descriptor = fs.openSync(temporary, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, JSON.stringify(manifest, null, 2) + '\n'); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  fs.renameSync(temporary, file);
}
function summary(manifest) {
  return { mode: 'diagnostic', localFiles: manifest.localFiles, classifications: manifest.counts, orphanCandidates: manifest.orphanCandidates.length,
    records: Object.fromEntries(['pending', 'blocked', 'committed', 'rolled_back'].map(status => [status, manifest.records.filter(row => row.status === status).length])),
    plannedObjects: manifest.entries.length, historicalReceiptClassifications: manifest.auditCounts, historicalReceiptBlocks: manifest.auditBlocked.length,
    databaseAccess: 'read-only-during-dry-run' };
}
async function main(args = process.argv.slice(2)) {
  const options = argumentsFor(args);
  require('dotenv').config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env', quiet: true });
  if (process.env.NODE_ENV === 'test') throw Error('REMOTE_MIGRATION_DISABLED_IN_TESTS');
  const images = require('../storage/images');
  const config = images.azureConfiguration();
  if (images.provider() !== 'azure' || config.endpoint.replace(/\/$/, '') !== 'https://streportacotiaacad01.blob.core.windows.net' || config.container !== 'denuncias') throw Error('UNEXPECTED_STORAGE_TARGET');
  const { databaseConfig } = require('../config/database');
  const database = databaseConfig();
  const fingerprint = createHash('sha256').update(JSON.stringify({ host: database.host.replace('-pooler.', '.'), port: database.port, database: database.database })).digest('hex');
  const target = { databaseFingerprint: fingerprint, endpoint: config.endpoint.replace(/\/$/, ''), container: config.container };
  const uploadRoot = path.resolve(__dirname, '../uploads');
  const relativeManifest = path.relative(path.resolve(__dirname, '..'), options.manifest);
  if (!relativeManifest || relativeManifest !== '..' && !relativeManifest.startsWith('..' + path.sep) && !path.isAbsolute(relativeManifest)) throw Error('KEEP_MANIFEST_OUTSIDE_BACKEND_ARTIFACT');
  fs.mkdirSync(path.dirname(options.manifest), { recursive: true, mode: 0o700 });
  const lock = `${options.manifest}.lock`;
  const handle = fs.openSync(lock, 'wx', 0o600);
  fs.writeFileSync(handle, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() })); fs.closeSync(handle);
  let db;
  try {
    const adapters = require('../storage/legacyMigrationAdapters');
    const prepare = adapters.localImages(uploadRoot);
    db = require('../models/rel');
    const repo = adapters.repository(db);
    let manifest;
    if (options.mode === 'dry-run') {
      if (fs.existsSync(options.manifest)) throw Error('MANIFEST_EXISTS_USE_NEW_PATH');
      const inventory = await require('./inventoryLegacyImages').inventory(uploadRoot);
      manifest = await engine.plan({ rows: await repo.list(), files: inventory.files, target, prepare });
      manifest.localFiles = { count: inventory.count || 0, bytes: inventory.bytes || 0, skipped: inventory.skipped.length };
      saveManifest(options.manifest, manifest);
    } else {
      manifest = JSON.parse(fs.readFileSync(options.manifest, 'utf8'));
      engine.validate(manifest, target);
      const dependencies = { target, prepare, ...adapters.blob(), compareAndSwap: repo.compareAndSwap, save: data => saveManifest(options.manifest, data) };
      if (options.mode === 'apply') await engine.apply(manifest, dependencies);
      if (options.mode === 'rollback') await engine.rollback(manifest, dependencies);
      if (options.mode === 'verify') {
        if (manifest.records.some(item => !['committed', 'rolled_back'].includes(item.status))) throw Error('PLAN_NOT_FULLY_COMMITTED_OR_ROLLED_BACK');
        const rows = await repo.list();
        for (const row of manifest.records) {
          const current = rows.find(item => item.kind === row.kind && String(item.id) === String(row.id));
          if (!current || !engine.equal(current.fields, row.status === 'rolled_back' ? row.before : row.after)) throw Error('REFERENCE_VERIFICATION_FAILED');
          for (const id of row.entries) {
            const entry = manifest.entries.find(item => item.id === id);
            if (row.status === 'rolled_back') {
              if ((await prepare(entry.source)).sha256 !== entry.sha256) throw Error('ROLLBACK_SOURCE_CHANGED');
            } else if (!await dependencies.verify(entry)) throw Error('BLOB_VERIFICATION_FAILED');
          }
        }
      }
    }
    console.log(JSON.stringify({ ...summary(manifest), mode: options.mode }, null, 2));
  } finally {
    try { if (db) await db.sequelize.close(); } finally { fs.unlinkSync(lock); }
  }
}
if (require.main === module) main().catch(error => {
  const code = /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : 'MIGRATION_DIAGNOSTIC_OR_EXECUTION_FAILED';
  console.error(JSON.stringify({ component: 'legacy-images', errorCode: code })); process.exitCode = 1;
});
module.exports = { argumentsFor, saveManifest, summary, main };
