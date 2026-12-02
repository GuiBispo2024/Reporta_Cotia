const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const images = require('./images');
const { processImage } = require('../utils/upload');
const { equal } = require('./legacyMigration');
const digest = buffer => createHash('sha256').update(buffer).digest('hex');
function localImages(root = path.resolve(__dirname, '../uploads')) {
  return async function prepare(name, withBuffer = false) {
    const ref = images.reference(`/uploads/${name}`);
    if (!ref || ref.provider !== 'local' || ref.key !== name) throw Error('UNSAFE_LOCAL_REFERENCE');
    const statRoot = await fs.promises.lstat(root);
    if (!statRoot.isDirectory() || statRoot.isSymbolicLink()) throw Error('UNSAFE_UPLOADS_ROOT');
    const file = path.join(root, name), stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 5 * 1024 * 1024 || path.dirname(await fs.promises.realpath(file)) !== await fs.promises.realpath(root)) throw Error('UNSAFE_LOCAL_FILE');
    const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    let bytes;
    try { bytes = await handle.readFile(); } finally { await handle.close(); }
    const buffer = await processImage({ buffer: bytes });
    return { sha256: digest(bytes), outputSha256: digest(buffer), outputBytes: buffer.length, ...(withBuffer ? { buffer } : {}) };
  };
}
function repository(db) {
  const model = kind => kind === 'User' ? db.User : kind === 'Denuncia' ? db.Denuncia : (() => { throw Error('INVALID_MODEL'); })();
  const fields = kind => kind === 'User' ? ['avatarUrl'] : ['imageUrl', 'imageUrls'];
  const snapshot = (kind, row) => Object.fromEntries(fields(kind).map(field => [field, row[field]]));
  return {
    async list() {
      return db.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
        if (db.sequelize.getDialect() === 'postgres') {
          await db.sequelize.query('SET TRANSACTION READ ONLY', { transaction });
          await db.sequelize.query("SET LOCAL statement_timeout = '15000ms'", { transaction });
        }
        const rows = [];
        for (const kind of ['Denuncia', 'User']) {
          for (const row of await model(kind).findAll({ attributes: ['id', ...fields(kind)], raw: true, transaction, order: [['id', 'ASC']] })) rows.push({ kind, id: row.id, fields: snapshot(kind, row) });
        }
        if (db.ReportSubmission) {
          const receipts = await db.ReportSubmission.findAll({ attributes: ['response'], raw: true, transaction });
          for (const [index, receipt] of receipts.entries()) rows.push({ kind: 'ReportSubmission', id: index + 1, auditOnly: true,
            fields: { imageUrl: receipt.response?.denuncia?.imageUrl ?? null, imageUrls: receipt.response?.denuncia?.imageUrls ?? [] } });
        }
        return rows;
      });
    },
    async compareAndSwap(kind, id, before, after) {
      return db.sequelize.transaction(async transaction => {
        if (db.sequelize.getDialect() === 'postgres') await db.sequelize.query("SET LOCAL lock_timeout = '3000ms'", { transaction });
        const row = await model(kind).findByPk(id, { attributes: ['id', ...fields(kind)], transaction, lock: transaction.LOCK.UPDATE });
        if (!row) throw Error('RECORD_DELETED');
        const current = snapshot(kind, row);
        if (equal(current, after)) return 'already-applied';
        if (!equal(current, before)) throw Error('CONCURRENT_REFERENCE_CHANGE');
        await model(kind).update(after, { where: { id }, transaction, hooks: false, individualHooks: false, silent: true, validate: false });
        return 'updated';
      });
    }
  };
}
function blob() {
  return {
    async put(entry, buffer) { await images.store(buffer, entry.folder, { key: entry.key }); },
    async verify(entry) {
      let stream;
      try { stream = await images.read(images.reference(`/media/azure/${entry.key}`)); }
      catch (error) { if (error.statusCode === 404 || error.status === 404) return false; throw error; }
      const hash = createHash('sha256'); let bytes = 0;
      try {
        for await (const chunk of stream) {
          bytes += chunk.length; if (bytes > entry.outputBytes) return false;
          hash.update(chunk);
        }
        return bytes === entry.outputBytes && hash.digest('hex') === entry.outputSha256;
      } finally { stream.destroy(); }
    }
  };
}
module.exports = { localImages, repository, blob, digest };
