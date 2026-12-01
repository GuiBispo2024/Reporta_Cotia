// Filesystem-only inventory. Never follows symlinks, reads a database or changes images.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
async function inventory(root = path.resolve(__dirname, '../uploads')) {
  const files = [], skipped = [];
  async function visit(directory) {
    for (const entry of (await fs.promises.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join('/');
      const stat = await fs.promises.lstat(absolute);
      if (stat.isSymbolicLink()) { skipped.push({ path: relative, reason: 'symlink' }); continue; }
      if (stat.isDirectory()) { await visit(absolute); continue; }
      if (!stat.isFile()) { skipped.push({ path: relative, reason: 'not-regular-file' }); continue; }
      const hash = crypto.createHash('sha256');
      for await (const chunk of fs.createReadStream(absolute)) hash.update(chunk);
      const item = { path: relative, bytes: stat.size, sha256: hash.digest('hex') };
      try {
        const meta = await sharp(absolute, { limitInputPixels: 25000000 }).metadata();
        Object.assign(item, { format: meta.format, width: meta.width, height: meta.height });
      } catch { item.metadataStatus = 'unreadable-or-over-limit'; }
      files.push(item);
    }
  }
  try { await visit(root); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return { directory: 'backend/uploads', exists: false, files, skipped }; }
  return { directory: 'backend/uploads', exists: true, count: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0), files, skipped };
}
if (require.main === module) inventory().then(result => console.log(JSON.stringify(result, null, 2)))
  .catch(() => { console.error('LEGACY_IMAGE_INVENTORY_FAILED'); process.exitCode = 1; });
module.exports = { inventory };
