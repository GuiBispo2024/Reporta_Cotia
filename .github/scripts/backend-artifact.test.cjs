const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { verifyZip } = require('./backend-package.cjs');
const helper = path.join(__dirname, 'backend-runtime.cjs');
function fixture(t, dependencies = { dotenv: '1.0.0' }) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'reporta-isolation-test-'));
  const root = path.join(base, 'artifact'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies }));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, root };
}
function moduleAt(directory, name, source) {
  const root = path.join(directory, 'node_modules', name); fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'index.js'), source);
}
function run(root, env = {}) {
  const script = `require(${JSON.stringify(helper)}).validate(${JSON.stringify(root)}, {linux:false,dependenciesOnly:true}).then(()=>console.log('artifact-only-ok')).catch(e=>{console.error(e.message);process.exitCode=1})`;
  return spawnSync(process.execPath, ['-e', script], { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', ...env }, timeout: 30000 });
}
test('rejects an artifact missing dotenv', t => {
  const { root } = fixture(t); const result = run(root);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /Artifact dependency failed: dotenv/);
});
test('rejects an artifact missing its runtime dependency tree', t => {
  const { root } = fixture(t, { express: '1', sequelize: '1', pg: '1', sharp: '1' });
  const result = run(root); assert.notEqual(result.status, 0); assert.match(result.stderr, /Artifact dependency failed: express/);
});
test('cannot satisfy a missing module using an ancestor installation or NODE_PATH', t => {
  const { base, root } = fixture(t); moduleAt(base, 'dotenv', 'module.exports = {};');
  const result = run(root, { NODE_PATH: path.join(base, 'node_modules') });
  assert.notEqual(result.status, 0); assert.match(result.stderr, /Artifact dependency failed: dotenv/);
});
test('rejects a transitive dependency resolved outside the artifact', t => {
  const { base, root } = fixture(t);
  moduleAt(root, 'dotenv', "module.exports = require('external-fixture');");
  moduleAt(base, 'external-fixture', 'module.exports = {};');
  assert.notEqual(run(root, { NODE_PATH: path.join(base, 'node_modules') }).status, 0);
});
test('loads an entirely internal synthetic dependency tree', t => {
  const { root } = fixture(t);
  moduleAt(root, 'dotenv', "module.exports = require('internal-fixture');");
  moduleAt(root, 'internal-fixture', 'module.exports = {};');
  const result = run(root); assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /artifact-only-ok/);
});
test('complete ZIP resolves real runtime modules and transforms Sharp after isolated extraction', { skip: !process.env.BACKEND_TEST_ZIP }, () => {
  const files = verifyZip(path.resolve(process.env.BACKEND_TEST_ZIP), { linux: process.platform === 'linux' });
  assert.ok(files > 0);
});
