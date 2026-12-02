const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
async function validate(root, { linux = true } = {}) {
  if (Number(process.versions.node.split('.')[0]) !== 24) throw Error('Node 24 required');
  if (linux && (process.platform !== 'linux' || process.arch !== 'x64')) throw Error('Linux x64 required');
  const load = createRequire(path.join(root, 'package.json'));
  const pkg = load('./package.json');
  for (const name of Object.keys(pkg.dependencies)) load(name);
  for (const name of ['index.js', 'app.js', 'scripts/queueProcess.js', 'scripts/processNotifications.js']) if (!fs.existsSync(path.join(root, name))) throw Error('Runtime entry missing');
  function syntax(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (['node_modules', 'tests', 'coverage', 'uploads'].includes(entry.name)) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) syntax(file);
      else if (/\.(?:c?js)$/.test(entry.name)) execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    }
  }
  syntax(root);
  const sharp = load('sharp');
  const output = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#3157aa' } }).rotate(90).webp().toBuffer();
  const metadata = await sharp(output).metadata();
  if (metadata.format !== 'webp' || metadata.width !== 2 || metadata.height !== 3) throw Error('Sharp transform failed');
  const spec = load('./utils/swagger').swaggerSpec;
  if (!spec.paths['/denuncia']?.post) throw Error('Swagger annotations missing');
  console.log(JSON.stringify({ component: 'backend-runtime', platform: process.platform, arch: process.arch, node: process.version, sharp: 'memory-transform-ok', syntax: 'ok', remoteAccess: false }));
}
if (require.main === module) validate(path.resolve(process.argv[2] || 'backend'), { linux: !process.argv.includes('--allow-local-platform') })
  .catch(() => { console.error('Backend runtime validation failed; no application server or worker was started.'); process.exitCode = 1; });
module.exports = { validate };
