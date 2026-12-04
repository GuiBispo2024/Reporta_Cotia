const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const app = 'reporta-cotia-api', group = 'rg-reporta-cotia';
function az(args) {
  try { return JSON.parse(execFileSync('az', [...args, '--only-show-errors', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 4 * 1024 * 1024 })); }
  catch { throw Error('Azure read failed. Check OIDC, subscription and Website Contributor scope; no settings were changed.'); }
}
function verifyConfiguration(account, site, config, settings, subscription) {
  const values = Object.fromEntries(settings.map(item => [item.name.toUpperCase(), String(item.value).toLowerCase()]));
  const disabled = value => ['false', '0'].includes(value);
  const problems = [];
  if (account.id !== subscription) problems.push('Wrong Azure subscription');
  if (site.name !== app || site.reserved !== true || !site.id?.toLowerCase().includes(`/resourcegroups/${group}/providers/microsoft.web/sites/${app}`)) problems.push('Wrong App Service target or OS');
  if (!/^NODE\|24(?:-lts)?$/i.test(config.linuxFxVersion || '')) problems.push('Configure Linux Node 24 LTS');
  if (config.appCommandLine !== 'npm start') problems.push('Set startup command to npm start');
  if (config.alwaysOn !== true) problems.push('Enable Always On on the existing B1 plan');
  if (!disabled(values.SCM_DO_BUILD_DURING_DEPLOYMENT)) problems.push('Set SCM_DO_BUILD_DURING_DEPLOYMENT=false');
  if (values.BUILD_FLAGS !== 'off') problems.push('Preserve BUILD_FLAGS=Off');
  if (values.WEBSITE_SKIP_RUNNING_KUDUAGENT !== 'false') problems.push('Set WEBSITE_SKIP_RUNNING_KUDUAGENT=false for Linux WebJobs');
  if (values.ENABLE_ORYX_BUILD && !disabled(values.ENABLE_ORYX_BUILD)) problems.push('Set ENABLE_ORYX_BUILD=false');
  if (values.PRE_BUILD_COMMAND || values.POST_BUILD_COMMAND || values.CUSTOM_BUILD_COMMAND || values.SCM_SCRIPT_GENERATOR_ARGS || values.PROJECT) problems.push('Review custom remote build commands/PROJECT settings');
  if (values.WEBSITE_RUN_FROM_PACKAGE && !disabled(values.WEBSITE_RUN_FROM_PACKAGE)) problems.push('Review WEBSITE_RUN_FROM_PACKAGE before extracted ZIP deployment');
  if (!/^[a-z0-9][a-z0-9.-]*\.azurewebsites\.net$/i.test(site.defaultHostName || '')) problems.push('Invalid official App Service hostname');
  if (problems.length) throw Error(problems.join('; '));
  return `https://${site.defaultHostName}/`;
}
function verifyScmPolicy(policy) {
  if (policy?.properties?.allow !== false) throw Error('Disable SCM Basic Auth Publishing Credentials before deployment; Azure CLI must use Microsoft Entra authentication. No policy was changed.');
}
function preflight() {
  const version = az(['version'])['azure-cli'];
  const [major, minor] = String(version).split('.').map(Number);
  if (!(major > 2 || major === 2 && minor >= 61)) throw Error('Azure CLI >=2.61 required for this deployment.');
  const account = az(['account', 'show']);
  const site = az(['webapp', 'show', '-g', group, '-n', app]);
  const config = az(['webapp', 'config', 'show', '-g', group, '-n', app]);
  // Capture only build-related settings, never print application secrets.
  const settings = az(['webapp', 'config', 'appsettings', 'list', '-g', group, '-n', app,
    '--query', "[?name=='WEBSITE_SKIP_RUNNING_KUDUAGENT' || name=='BUILD_FLAGS' || name=='SCM_DO_BUILD_DURING_DEPLOYMENT' || name=='ENABLE_ORYX_BUILD' || name=='PRE_BUILD_COMMAND' || name=='POST_BUILD_COMMAND' || name=='CUSTOM_BUILD_COMMAND' || name=='SCM_SCRIPT_GENERATOR_ARGS' || name=='PROJECT' || name=='WEBSITE_RUN_FROM_PACKAGE'].{name:name,value:value}"]);
  const url = verifyConfiguration(account, site, config, settings, process.env.AZURE_SUBSCRIPTION_ID);
  const policy = az(['rest', '--method', 'get', '--url', `https://management.azure.com${site.id}/basicPublishingCredentialsPolicies/scm?api-version=2022-03-01`]);
  verifyScmPolicy(policy);
  if (!process.env.GITHUB_OUTPUT) throw Error('GitHub output file missing');
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `health_url=${url}\n`);
  console.log('App Service configuration verified; no infrastructure setting was changed.');
}
async function health(url, { attempts = 12, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), request = fetch } = {}) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.pathname !== '/' || target.search || target.hash || target.username || target.password || !target.hostname.endsWith('.azurewebsites.net')) throw Error('Invalid health URL');
  for (let index = 0; index < attempts; index++) {
    try {
      const response = await request(target, { signal: AbortSignal.timeout(10000), redirect: 'error', headers: { Accept: 'application/json' } });
      if (response.status === 200) {
        const body = await response.json();
        if (body.name === 'Reporta Cotia API' && body.status === 'ok' && body.database === 'connected') {
          console.log('HTTPS health verified: API available and PostgreSQL connected.'); return;
        }
      }
    } catch { /* Retry startup, invalid JSON or transient connection failure. */ }
    if (index + 1 < attempts) await wait(10000);
  }
  throw Error('Health failed. See App Service Log stream and az webapp log deployment list -g rg-reporta-cotia -n reporta-cotia-api. No automatic rollback was performed.');
}
if (require.main === module) Promise.resolve().then(() => {
  if (process.argv[2] === 'preflight') return preflight();
  if (process.argv[2] === 'health') return health(process.env.HEALTH_URL);
  throw Error('Invalid Azure validation mode');
}).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { verifyConfiguration, verifyScmPolicy, health };
