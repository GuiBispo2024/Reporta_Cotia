const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { createRequire } = Module;
const { execFileSync } = require('node:child_process');
const { fileURLToPath } = require('node:url');
const { validateWebJobs } = require('./backend-webjobs.cjs');
function isolate(root) {
  const boundary = fs.realpathSync(root);
  const inside = file => { const relative = path.relative(boundary, fs.realpathSync(file)); return relative === '' || !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative); };
  const resolve = Module._resolveFilename, paths = Module._nodeModulePaths;
  Module._nodeModulePaths = function (from) { return paths.call(this, from).filter(candidate => candidate === path.join(boundary, 'node_modules') || candidate.startsWith(boundary + path.sep)); };
  Module._resolveFilename = function (request, parent, ...args) {
    const result = resolve.call(this, request, parent, ...args);
    if (!Module.isBuiltin(result) && !inside(result)) {
      const error = new Error('Dependency resolved outside artifact'); error.code = 'ARTIFACT_EXTERNAL_DEPENDENCY'; throw error;
    }
    return result;
  };
  const hooks = Module.registerHooks({ resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    if (!result.url.startsWith('node:') && (!result.url.startsWith('file:') || !inside(fileURLToPath(result.url)))) {
      const error = new Error('Dependency resolved outside artifact'); error.code = 'ARTIFACT_EXTERNAL_DEPENDENCY'; throw error;
    }
    return result;
  } });
  return () => { hooks.deregister(); Module._resolveFilename = resolve; Module._nodeModulePaths = paths; };
}
async function validateInside(root, { linux = true, dependenciesOnly = false } = {}) {
  if (Number(process.versions.node.split('.')[0]) !== 24) throw Error('Node 24 required');
  if (linux && (process.platform !== 'linux' || process.arch !== 'x64')) throw Error('Linux x64 required');
  const load = createRequire(path.join(root, 'package.json'));
  const pkg = load('./package.json');
  for (const name of Object.keys(pkg.dependencies)) {
    try { load.resolve(name); load(name); }
    catch (cause) { const error = new Error(`Artifact dependency failed: ${name} (${cause.code || 'LOAD_FAILED'})`); error.code = cause.code; throw error; }
  }
  if (dependenciesOnly) return;
  validateWebJobs(root, { executable: linux });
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
async function validate(root, options) {
  const restore = isolate(root);
  try { return await validateInside(root, options); }
  finally { restore(); }
}
if (require.main === module) validate(path.resolve(process.argv[2] || 'backend'), { linux: !process.argv.includes('--allow-local-platform') })
  .catch(error => { console.error(error.message.startsWith('Artifact dependency failed:') ? error.message : 'Backend runtime validation failed; no application server or worker was started.'); process.exitCode = 1; });
module.exports = { validate, isolate };
