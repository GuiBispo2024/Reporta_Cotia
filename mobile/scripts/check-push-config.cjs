const fs = require('node:fs');
const path = require('node:path');
const appConfig = require('../app.config');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
process.env.APP_ENV = process.argv[2] || 'development';
const errors = [];
let config;
try { config = appConfig(); } catch (error) { errors.push(/google.services|GOOGLE_SERVICES/.test(error.message) ? 'ANDROID_FIREBASE_CONFIG_INVALID' : 'API_ENVIRONMENT_INVALID'); }
let firebaseClient = 'not_provided';
if (config?.android.googleServicesFile) {
  try {
    const value = JSON.parse(fs.readFileSync(path.resolve(config.android.googleServicesFile), 'utf8'));
    firebaseClient = value.type === 'service_account' || value.private_key ? 'private_credential_refused'
      : value.client?.some(client => client.client_info?.android_client_info?.package_name === config.android.package) ? 'package_matches' : 'package_mismatch';
  } catch { firebaseClient = 'unreadable'; }
}
if (config && !uuid.test(config.extra.eas.projectId || '')) errors.push('EAS_PROJECT_ID_INVALID');
if (firebaseClient !== 'package_matches') errors.push('ANDROID_FIREBASE_CLIENT_NOT_READY');
if (config && /example\.(?:org|com)|localhost|127\.0\.0\.1/.test(new URL(config.extra.apiBaseUrl).hostname) && process.env.APP_ENV !== 'development') errors.push('API_NOT_RELEASE_READY');
console.log(JSON.stringify({ component: 'push-build-diagnostics', environment: process.env.APP_ENV,
  projectId: config?.extra.eas.projectId, androidPackage: config?.android.package,
  apiBaseUrl: config?.extra.apiBaseUrl, firebaseClient, errors,
  fcmV1Credentials: 'requires_authenticated_eas_verification', apkGenerated: false }, null, 2));
if (process.argv.includes('--strict') && errors.length) process.exitCode = 1;
