const { randomUUID } = require('node:crypto');
const images = require('./images');
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = value => JSON.parse(JSON.stringify(value));
function classify(value) {
  if (value === null || value === '') return { type: 'empty' };
  if (typeof value !== 'string') return { type: 'invalid' };
  let pathname = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.username || url.password || url.search || url.hash) return { type: 'invalid' };
      pathname = url.pathname;
      const ref = images.reference(value);
      if (ref) return { type: ref.provider === 'local' ? 'local' : 'azure', ref };
      if (/^\/uploads\//i.test(pathname)) return { type: 'invalid' };
      return { type: 'external' };
    } catch { return { type: 'invalid' }; }
  }
  if (/^\/?imagens_padrao\/[a-z0-9_-]+\.(svg|png|jpe?g|webp)$/i.test(pathname)) return { type: 'standard' };
  const ref = images.reference(value);
  return ref ? { type: ref.provider === 'local' ? 'local' : 'azure', ref } : { type: 'invalid' };
}
function mapFields(kind, fields, replace) {
  return kind === 'User' ? { avatarUrl: replace(fields.avatarUrl) }
    : { imageUrl: replace(fields.imageUrl), imageUrls: fields.imageUrls.map(replace) };
}
async function plan({ rows, files, target, prepare }) {
  const manifest = { version: 1, id: randomUUID(), createdAt: new Date().toISOString(), target, entries: [], records: [], counts: {}, auditCounts: {}, auditBlocked: [], orphanCandidates: [] };
  const entries = new Map(), used = new Set();
  for (const row of rows) {
    const before = clone(row.fields);
    const values = row.kind === 'User' ? [before.avatarUrl] : [before.imageUrl, ...(Array.isArray(before.imageUrls) ? before.imageUrls : [])];
    const classifications = values.map(classify);
    for (const item of classifications) {
      const counts = row.auditOnly ? manifest.auditCounts : manifest.counts;
      counts[item.type] = (counts[item.type] || 0) + 1;
      if (item.type === 'local') used.add(item.ref.key);
    }
    if (row.auditOnly) {
      if (classifications.some(item => ['local', 'invalid'].includes(item.type))) manifest.auditBlocked.push({ kind: row.kind, id: row.id, reason: 'HISTORICAL_RECEIPT_REQUIRES_REVIEW' });
      continue;
    }
    // Invalid values (including query tokens) must never be copied to the manifest.
    if (classifications.some(item => item.type === 'invalid') || row.kind === 'Denuncia' && !Array.isArray(before.imageUrls)) {
      manifest.records.push({ kind: row.kind, id: row.id, status: 'blocked', reason: 'INVALID_REFERENCE' }); continue;
    }
    if (!classifications.some(item => item.type === 'local')) continue;
    const folder = row.kind === 'User' ? 'perfis' : 'denuncias';
    const record = { kind: row.kind, id: row.id, before, entries: [], status: 'pending' };
    const replacements = new Map();
    for (let index = 0; index < values.length; index++) {
      const item = classifications[index];
      if (item.type !== 'local') continue;
      const id = `${folder}:${item.ref.key}`;
      try {
        if (!entries.has(id)) {
          const content = await prepare(item.ref.key);
          entries.set(id, { id, source: item.ref.key, folder, sha256: content.sha256, outputSha256: content.outputSha256, outputBytes: content.outputBytes, key: `${folder}/${randomUUID()}.webp`, status: 'planned' });
        }
        const entry = entries.get(id);
        replacements.set(values[index], `/media/azure/${entry.key}`);
        if (!record.entries.includes(id)) record.entries.push(id);
      } catch { record.status = 'blocked'; record.reason = 'MISSING_OR_INVALID_LOCAL_IMAGE'; }
    }
    record.after = mapFields(row.kind, before, value => replacements.get(value) || value);
    manifest.records.push(record);
  }
  manifest.entries = [...entries.values()];
  manifest.orphanCandidates = files.filter(file => !used.has(file.path));
  return manifest;
}
function validate(manifest, target) {
  if (manifest.version !== 1 || !equal(manifest.target, target) || !Array.isArray(manifest.entries) || !Array.isArray(manifest.records) || !Array.isArray(manifest.auditBlocked)) throw Error('MANIFEST_TARGET_OR_SCHEMA_MISMATCH');
  const entries = new Map();
  for (const entry of manifest.entries) {
    const source = images.reference(`/uploads/${entry.source}`);
    if (!source || source.provider !== 'local' || !['denuncias', 'perfis'].includes(entry.folder)
      || entry.id !== `${entry.folder}:${entry.source}` || !new RegExp(`^${entry.folder}/[0-9a-f-]{36}\\.webp$`).test(entry.key)
      || !/^[a-f0-9]{64}$/.test(entry.sha256) || !/^[a-f0-9]{64}$/.test(entry.outputSha256)
      || !Number.isSafeInteger(entry.outputBytes) || entry.outputBytes <= 0 || entries.has(entry.id)) throw Error('INVALID_MANIFEST_ENTRY');
    entries.set(entry.id, entry);
  }
  const seen = new Set();
  for (const row of manifest.records) {
    const identity = `${row.kind}:${row.id}`;
    if (!['Denuncia', 'User'].includes(row.kind) || !Number.isSafeInteger(Number(row.id)) || Number(row.id) < 1 || seen.has(identity)) throw Error('INVALID_MANIFEST_RECORD');
    seen.add(identity);
    if (row.status === 'blocked') continue;
    if (!['pending', 'committed', 'rolled_back'].includes(row.status)) throw Error('INVALID_MANIFEST_STATUS');
    const refs = new Set();
    const expected = mapFields(row.kind, row.before, value => {
      const item = classify(value);
      if (item.type === 'invalid') throw Error('INVALID_MANIFEST_REFERENCE');
      if (item.type !== 'local') return value;
      const id = `${row.kind === 'User' ? 'perfis' : 'denuncias'}:${item.ref.key}`;
      const entry = entries.get(id); if (!entry) throw Error('MANIFEST_ENTRY_MISSING');
      refs.add(id); return `/media/azure/${entry.key}`;
    });
    if (!equal(expected, row.after) || !equal([...refs].sort(), [...row.entries].sort())) throw Error('MANIFEST_REFERENCE_MISMATCH');
  }
}
async function apply(manifest, { target, prepare, put, verify, compareAndSwap, save }) {
  validate(manifest, target);
  if (manifest.auditBlocked.length || manifest.records.some(row => row.status === 'blocked' || row.status === 'rolled_back')) throw Error('PLAN_HAS_BLOCKED_OR_ROLLED_BACK_RECORDS');
  // Persist the exact UUIDs before the first remote operation, including retries.
  await save(manifest);
  const needed = new Set(manifest.records.filter(row => row.status !== 'committed').flatMap(row => row.entries));
  for (const entry of manifest.entries.filter(item => needed.has(item.id))) {
    const content = await prepare(entry.source, true);
    if (content.sha256 !== entry.sha256 || content.outputSha256 !== entry.outputSha256 || content.outputBytes !== entry.outputBytes) throw Error('SOURCE_OR_PROCESSOR_CHANGED');
    // A previous interrupted upload may have succeeded: verify before attempting a write.
    if (!await verify(entry)) {
      try { await put(entry, content.buffer); }
      catch { if (!await verify(entry)) throw Error('UPLOAD_FAILED_OR_INTEGRITY_MISMATCH'); }
      if (!await verify(entry)) throw Error('UPLOAD_INTEGRITY_MISMATCH');
    }
    entry.status = 'verified'; await save(manifest);
  }
  for (const row of manifest.records) {
    if (row.status === 'committed') continue;
    await compareAndSwap(row.kind, row.id, row.before, row.after);
    row.status = 'committed'; await save(manifest);
  }
  return manifest;
}
async function rollback(manifest, { target, prepare, compareAndSwap, save }) {
  validate(manifest, target);
  for (const row of [...manifest.records].reverse()) {
    if (['blocked', 'rolled_back'].includes(row.status)) continue;
    // Also reconcile pending rows: DB commit may precede the last manifest write.
    for (const id of row.entries) {
      const entry = manifest.entries.find(item => item.id === id);
      if ((await prepare(entry.source)).sha256 !== entry.sha256) throw Error('ROLLBACK_SOURCE_CHANGED');
    }
    await compareAndSwap(row.kind, row.id, row.after, row.before);
    row.status = 'rolled_back'; await save(manifest);
  }
}
module.exports = { classify, plan, validate, apply, rollback, equal };
