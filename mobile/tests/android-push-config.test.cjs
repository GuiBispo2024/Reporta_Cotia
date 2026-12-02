const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validateAndroidFirebase } = require('../config/androidPush.cjs');
test('configuração Firebase confere package e recusa credencial privada no cliente', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reporta-fcm-test-'));
  const file = path.join(dir, 'client.json');
  try {
    validateAndroidFirebase(undefined, 'br.com.reportacotia.app');
    assert.throws(() => validateAndroidFirebase(undefined, 'br.com.reportacotia.app.staging', { required: true }), /obrigatório/);
    assert.throws(() => validateAndroidFirebase(file, 'br.com.reportacotia.app'), /legível/);
    fs.writeFileSync(file, JSON.stringify({ type: 'service_account', private_key: 'synthetic-do-not-use' }));
    assert.throws(() => validateAndroidFirebase(file, 'br.com.reportacotia.app'), /credencial privada/);
    fs.writeFileSync(file, JSON.stringify({ project_info: { project_number: '123', project_id: 'synthetic' }, client: [{ client_info: { android_client_info: { package_name: 'br.com.reportacotia.app.staging' } } }] }));
    assert.throws(() => validateAndroidFirebase(file, 'br.com.reportacotia.app'), /package/);
    validateAndroidFirebase(file, 'br.com.reportacotia.app.staging');
  } finally { fs.unlinkSync(file); fs.rmdirSync(dir); }
});
