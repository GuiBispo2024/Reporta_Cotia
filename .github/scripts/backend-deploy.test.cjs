const test = require('node:test');
const assert = require('node:assert/strict');
const { safeName, sensitive } = require('./backend-package.cjs');
const { verifyConfiguration, verifyScmPolicy, health } = require('./azure-backend.cjs');
test('archive policy rejects secrets, user files and unsafe paths while retaining runtime hidden files', () => {
  for (const name of ['../index.js', '/index.js', 'backend/package.json', 'config/.env.production', 'config/.npmrc', 'uploads/photo.webp', 'config/secret.pem', 'config/firebase-adminsdk.json', 'config/db.sql', 'coverage/file.js', 'models/../index.js']) assert.throws(() => safeName(name));
  for (const name of ['.sequelizerc', 'node_modules/.package-lock.json', 'node_modules/.bin/tool', 'migrations/baseline.js', 'queue/client.js']) assert.doesNotThrow(() => safeName(name));
});
test('content policy recognizes private keys and service accounts without showing their contents', () => {
  assert.equal(sensitive(Buffer.from(JSON.stringify({ type: 'service_account' }))), true);
  assert.equal(sensitive(Buffer.from(['-----BEGIN PRIVATE KEY-----', 'A'.repeat(64), '-----END PRIVATE KEY-----'].join('\n'))), true);
  assert.equal(sensitive(Buffer.from(['-----BEGIN PRIVATE KEY-----', '...', '-----END PRIVATE KEY-----'].join('\n'))), false);
  assert.equal(sensitive(Buffer.from('module.exports = {};')), false);
});
const account = { id: 'synthetic-subscription' };
const site = { name: 'reporta-cotia-api', reserved: true, id: '/subscriptions/synthetic-subscription/resourceGroups/rg-reporta-cotia/providers/Microsoft.Web/sites/reporta-cotia-api', defaultHostName: 'reporta-cotia-api-synthetic.brazilsouth-01.azurewebsites.net' };
const config = { linuxFxVersion: 'NODE|24-lts', appCommandLine: 'npm start', alwaysOn: true };
const settings = [{ name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }, { name: 'BUILD_FLAGS', value: 'Off' }, { name: 'WEBSITE_SKIP_RUNNING_KUDUAGENT', value: 'false' }];
test('SCM Basic Auth must be disabled so CLI cannot fall back to publishing credentials', () => {
  assert.doesNotThrow(() => verifyScmPolicy({ properties: { allow: false } }));
  assert.throws(() => verifyScmPolicy({ properties: { allow: true } }));
  assert.throws(() => verifyScmPolicy({}));
});
test('preflight accepts configured target and rejects remote build, startup and subscription drift', () => {
  assert.equal(verifyConfiguration(account, site, config, settings, account.id), `https://${site.defaultHostName}/`);
  assert.throws(() => verifyConfiguration(account, site, config, settings, 'other'));
  assert.throws(() => verifyConfiguration(account, site, { ...config, alwaysOn: false }, settings, account.id));
  assert.throws(() => verifyConfiguration(account, site, { ...config, appCommandLine: '' }, settings, account.id));
  assert.throws(() => verifyConfiguration(account, site, config, [], account.id));
  assert.throws(() => verifyConfiguration(account, site, config, [...settings, { name: 'ENABLE_ORYX_BUILD', value: 'true' }], account.id));
});
test('health retries unavailable responses and requires API identity plus database connection', async () => {
  let calls = 0;
  await health(`https://${site.defaultHostName}/`, { attempts: 2, wait: async () => {}, request: async () => ({ status: ++calls === 1 ? 503 : 200, json: async () => ({ name: 'Reporta Cotia API', status: 'ok', database: 'connected' }) }) });
  assert.equal(calls, 2);
  await assert.rejects(health(`https://${site.defaultHostName}/`, { attempts: 1, request: async () => ({ status: 200, json: async () => ({ status: 'ok' }) }) }));
  await assert.rejects(health('http://untrusted.example/'));
});
