const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { jobs, validateWebJobs } = require('./backend-webjobs.cjs');
const roots = ['App_Data', 'analytics', 'config', 'constants', 'controllers', 'imagens_padrao', 'middlewares', 'migrations', 'models', 'notifications', 'queue', 'repositories', 'scripts', 'seed', 'services', 'storage', 'utils', 'node_modules'];
const rootFiles = ['package.json', 'package-lock.json', 'index.js', 'app.js', '.sequelizerc'];
const required = [...rootFiles, 'scripts/queueProcess.js', 'scripts/processNotifications.js', 'queue/client.js', 'queue/processing.js', 'notifications/worker.js', 'storage/images.js', 'config/database.js', 'models/rel.js'];
function safeName(name) {
  if (!name || name.includes('\\') || name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').some(part => part === '..' || part === '.')) throw Error('Unsafe archive path');
  const parts = name.toLowerCase().split('/');
  if (parts.some(part => /^\.env(?:\.|$)/.test(part) || ['.git', '.azure', '.ssh', '.npmrc', '.netrc', '.pypirc', 'id_rsa', 'id_ed25519', 'uploads', 'coverage', 'backups', 'backup', 'credenciais_firebase'].includes(part))
    || /\.(?:pem|key|p12|pfx|sql|dump|bak|zip|tar|tgz|gz)$/i.test(name)
    || /(?:service[-_]?account|firebase[-_]?adminsdk|credentials?)(?:[-_.].*)?\.json$/i.test(name)) throw Error('Forbidden artifact file');
  if (!rootFiles.includes(name) && !roots.includes(name.split('/')[0])) throw Error('Unexpected artifact root');
}
function sensitive(bytes) {
  // Azure SDK ships the public Azurite emulator key; dotenv documents truncated keys.
  // Exempt only that exact public key, and require actual key material in PEM blocks.
  const value = bytes.toString('utf8').replaceAll('AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==', 'AccountKey=<public-azurite-key>');
  return [...value.matchAll(/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----([\s\S]*?)-----END (?:[A-Z]+ )?PRIVATE KEY-----/g)].some(match => /[A-Za-z0-9+/=]{32,}/.test(match[1]))
    || /"type"\s*:\s*"service_account"/.test(value)
    || /(?:postgres(?:ql)?:\/\/)[^\s/'"<>]+:[^\s/'"<>]+@/i.test(value)
    || /(?:AccountKey|SharedAccessSignature)\s*=\s*[A-Za-z0-9+/]{20,}/i.test(value);
}
function scan(directory) {
  const realRoot = fs.realpathSync(directory);
  const names = [];
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      const name = path.relative(directory, absolute).split(path.sep).join('/');
      safeName(name);
      if (entry.isSymbolicLink()) {
        const resolved = fs.realpathSync(absolute);
        if (!resolved.startsWith(realRoot + path.sep)) throw Error('Artifact symlink escapes root');
      } else if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        if (sensitive(fs.readFileSync(absolute))) throw Error('Credential-like artifact content detected');
        names.push(name);
      } else throw Error('Unsupported artifact entry');
    }
  }
  visit(directory);
  for (const name of required) if (!names.includes(name)) throw Error('Missing required runtime file');
  validateWebJobs(directory);
  if (!names.some(name => name.startsWith('migrations/') && name.endsWith('.js')) || !names.some(name => name.startsWith('imagens_padrao/') && name.endsWith('.svg'))) throw Error('Missing runtime resources');
  const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'package.json')));
  const lock = JSON.parse(fs.readFileSync(path.join(directory, 'package-lock.json')));
  if (pkg.scripts.start !== 'node index.js' || lock.lockfileVersion !== 3) throw Error('Unexpected package configuration');
  for (const group of ['dependencies', 'devDependencies']) if (JSON.stringify(pkg[group]) !== JSON.stringify(lock.packages[''][group])) throw Error('Manifest and lockfile differ');
  for (const dependency of ['jest', 'sqlite3', 'supertest', 'sequelize-cli']) if (fs.existsSync(path.join(directory, 'node_modules', dependency))) throw Error('Development dependency in production artifact');
  return names.length;
}
function stage(source, destination) {
  if (fs.existsSync(destination)) throw Error('Staging directory must not exist');
  fs.mkdirSync(destination, { recursive: true });
  for (const name of [...rootFiles, ...roots]) {
    const from = path.join(source, name);
    if (!fs.existsSync(from)) throw Error('Missing staging source');
    fs.cpSync(from, path.join(destination, name), { recursive: true, dereference: false, verbatimSymlinks: true,
      filter: item => !/^readme(?:\.|$)/i.test(path.basename(item)) });
  }
  for (const job of jobs) fs.chmodSync(path.join(destination, 'App_Data/jobs/continuous', job, 'run.sh'), 0o755);
  return scan(destination);
}
function verifyZip(archive, { linux = true } = {}) {
  const unzip = process.env.UNZIP_BIN || 'unzip';
  execFileSync(unzip, ['-tq', archive], { stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 });
  const names = execFileSync(unzip, ['-Z1', archive], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim().split('\n');
  const seen = new Set();
  for (let name of names) {
    name = name.replace(/\/$/, '');
    safeName(name);
    if (seen.has(name)) throw Error('Duplicate ZIP path');
    seen.add(name);
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'reporta-zip-check-'));
  try {
    execFileSync(unzip, ['-q', archive, '-d', temporary], { stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 });
    const files = scan(temporary);
    // Fresh process + root guard: never validate against the checkout or global modules.
    const env = { ...process.env };
    delete env.NODE_PATH; delete env.NODE_OPTIONS;
    const flags = linux ? [] : ['--allow-local-platform'];
    try {
      execFileSync(process.execPath, [path.join(__dirname, 'backend-runtime.cjs'), temporary, ...flags], {
        cwd: temporary, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000, maxBuffer: 4 * 1024 * 1024
      });
    } catch (error) {
      const diagnostic = String(error.stderr || '').match(/Artifact dependency failed: [@a-z0-9/_-]+ \([A-Z_]+\)/i);
      throw Error(diagnostic ? diagnostic[0] : 'Extracted artifact runtime validation failed');
    }
    console.log('Extracted ZIP: all production dependencies loaded inside artifact; Sharp memory transform passed.');
    return files;
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
if (require.main === module) {
  try {
    const [mode, first, second] = process.argv.slice(2);
    const files = mode === 'stage' ? stage(path.resolve(first), path.resolve(second)) : mode === 'zip' ? verifyZip(path.resolve(first), { linux: !process.argv.includes('--allow-local-platform') }) : mode === 'scan' ? scan(path.resolve(first)) : (() => { throw Error('Invalid mode'); })();
    console.log(JSON.stringify({ component: 'backend-package', status: 'validated', files }));
  } catch (error) { console.error(error.message.startsWith('Artifact dependency failed:') ? error.message : 'Backend package validation failed: forbidden content, missing files, invalid ZIP or dependency layout.'); process.exitCode = 1; }
}
module.exports = { safeName, sensitive, scan, stage, verifyZip };
