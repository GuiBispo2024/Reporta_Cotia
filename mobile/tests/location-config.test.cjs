const { test } = require('node:test');
const assert = require('node:assert/strict');
const appConfig = require('../app.config.js');
test('ambientes preservam GPS e plugins existentes sem mapas nativos', () => {
  const previous = { ...process.env };
  try {
    for (const APP_ENV of ['development', 'staging', 'production']) {
      Object.assign(process.env, { APP_ENV, API_BASE_URL: 'https://api.example.org', API_TIMEOUT_MS: '15000' });
      const config = appConfig();
      const names = config.plugins.map(plugin => Array.isArray(plugin) ? plugin[0] : plugin);
      assert.ok(names.includes('expo-location'));
      for (const plugin of ['expo-notifications', 'expo-secure-store', 'expo-image-picker', 'expo-dev-client']) assert.ok(names.includes(plugin));
      assert.ok(!names.some(name => /ReportMaps|react-native-maps/.test(name)));
      assert.equal(config.extra.mapsAndroidConfigured, undefined);
      assert.ok(config.extra.eas.projectId);
      assert.equal(config.android.package, `br.com.reportacotia.app${APP_ENV === 'production' ? '' : '.' + APP_ENV}`);
      assert.equal(config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-notifications')[1].defaultChannel, 'reports');
      assert.ok(config.scheme);
      const location = config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-location')[1];
      assert.notEqual(location.isAndroidBackgroundLocationEnabled, true);
      assert.notEqual(location.isIosBackgroundLocationEnabled, true);
    }
  } finally { process.env = previous; }
});
