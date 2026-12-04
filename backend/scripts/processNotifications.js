require('dotenv').config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env', quiet: true });
const { setTimeout: delay } = require('node:timers/promises');
async function main({ args = process.argv.slice(2), env = process.env, signals = process, wait = delay,
  loadDatabase = () => require('../models/rel'), loadWorker = () => require('../notifications/worker'),
  log = record => console.log(JSON.stringify(record)) } = {}) {
  if (args.some(arg => arg !== '--once')) throw Error('Invalid notification process arguments');
  const once = args.includes('--once');
  if (env.PUSH_DELIVERY_ENABLED !== 'true') { log({ component: 'push-worker', status: 'disabled' }); return; }
  const pollMs = Number(env.PUSH_POLL_MS || 5000), idleMax = Number(env.PUSH_IDLE_MAX_MS || pollMs), batchSize = Number(env.PUSH_BATCH_SIZE || 20);
  if (!Number.isSafeInteger(pollMs) || pollMs < 1000 || pollMs > 900000 || !Number.isSafeInteger(idleMax) || idleMax < pollMs || idleMax > 900000 || !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) throw Error('Invalid push process configuration');
  const { sequelize } = loadDatabase(), { runBatch } = loadWorker();
  let stopping = false, idle = 0;
  const abort = new AbortController(), stop = () => { stopping = true; abort.abort(); };
  signals.once('SIGTERM', stop); signals.once('SIGINT', stop);
  try {
    await sequelize.authenticate();
    if (stopping) return;
    log({ component: 'push-worker', status: 'started', mode: once ? 'once' : 'continuous', timestamp: new Date().toISOString() });
    do {
      try {
        const result = await runBatch({ batchSize });
        idle = result.processed ? 0 : Math.min(idle + 1, 20);
      } catch {
        idle = Math.min(idle + 1, 20);
        log({ component: 'push-worker', errorCode: 'BATCH_FAILED' }); if (once) signals.exitCode = 1;
      }
      if (!once && !stopping) await wait(Math.min(idleMax, pollMs * 2 ** idle), undefined, { signal: abort.signal }).catch(() => {});
    } while (!once && !stopping);
  } finally {
    signals.removeListener('SIGTERM', stop); signals.removeListener('SIGINT', stop);
    await sequelize.close();
  }
}
if (require.main === module) main().catch(() => { console.error(JSON.stringify({ component: 'push-worker', errorCode: 'START_FAILED' })); process.exitCode = 1; });
module.exports = { main };
