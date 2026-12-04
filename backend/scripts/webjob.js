const fs = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const jobs = { 'queue-publisher': 'publisher', 'queue-worker': 'worker', 'notifications-worker': 'notifications' };
async function main({ name = process.argv[2], env = process.env, signals = process, wait = delay,
  exists = fs.existsSync, watch = setInterval, unwatch = clearInterval,
  loadQueue = () => require('./queueProcess'), loadNotifications = () => require('./processNotifications'),
  log = record => console.log(JSON.stringify(record)) } = {}) {
  if (!jobs[name]) throw Error('INVALID_WEBJOB');
  if (Number(process.versions.node.split('.')[0]) !== 24) throw Error('WEBJOB_REQUIRES_NODE_24');
  const abort = new AbortController(), stop = () => abort.abort();
  signals.on('SIGTERM', stop); signals.on('SIGINT', stop);
  const timer = watch(() => {
    if (env.WEBJOBS_SHUTDOWN_FILE && exists(env.WEBJOBS_SHUTDOWN_FILE) && !abort.signal.aborted) signals.emit('SIGTERM');
  }, 1000);
  const previous = {};
  try {
    if (env.WEBJOBS_SHUTDOWN_FILE && exists(env.WEBJOBS_SHUTDOWN_FILE)) return;
    const enabled = env[name === 'notifications-worker' ? 'PUSH_DELIVERY_ENABLED' : 'AZURE_QUEUE_ENABLED'] === 'true';
    if (!enabled) {
      log({ component: name, status: 'disabled', databaseLoaded: false, node: process.version, managedIdentityEndpointPresent: !!env.IDENTITY_ENDPOINT });
      // Continuous jobs must remain alive while disabled, without repeated DB/SDK startups.
      while (!abort.signal.aborted) await wait(60000, undefined, { signal: abort.signal }).catch(() => {});
      return;
    }
    if (name !== 'notifications-worker' && env.WEBSITE_INSTANCE_ID && (!env.IDENTITY_ENDPOINT || !env.IDENTITY_HEADER)) throw Error('WEBJOB_MANAGED_IDENTITY_ENDPOINT_UNAVAILABLE');
    const maximum = Number(env.WEBJOB_DB_POOL_MAX || 1);
    if (!Number.isInteger(maximum) || maximum < 1 || maximum > 5) throw Error('INVALID_WEBJOB_POOL');
    const scoped = { DB_POOL_MAX: String(maximum), DB_POOL_MIN: '0', DB_APPLICATION_NAME: `reporta-${name}`,
      AZURE_QUEUE_POLL_MS: env.WEBJOB_QUEUE_POLL_MS || '10000', AZURE_QUEUE_IDLE_MAX_MS: env.WEBJOB_IDLE_MAX_MS || '60000',
      PUSH_POLL_MS: env.WEBJOB_PUSH_POLL_MS || '30000', PUSH_IDLE_MAX_MS: env.WEBJOB_IDLE_MAX_MS || '60000',
      PUSH_BATCH_SIZE: env.WEBJOB_PUSH_BATCH_SIZE || '5' };
    for (const [key, value] of Object.entries(scoped)) { previous[key] = env[key]; env[key] = value; }
    log({ component: name, status: 'starting', poolMax: maximum, node: process.version, managedIdentityEndpointPresent: !!env.IDENTITY_ENDPOINT });
    if (name === 'notifications-worker') await loadNotifications().main({ args: [], env, signals, wait, log });
    else await loadQueue().main({ args: [jobs[name]], env, signals, wait, log });
  } finally {
    unwatch(timer); signals.removeListener('SIGTERM', stop); signals.removeListener('SIGINT', stop);
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete env[key]; else env[key] = value; }
  }
}
if (require.main === module) main().catch(error => { console.error(JSON.stringify({ component: 'webjob', errorCode: /^[A-Z][A-Z_]+$/.test(error.message) ? error.message : 'WEBJOB_START_OR_RUNTIME_FAILED' })); process.exitCode = 1; });
module.exports = { main, jobs };
