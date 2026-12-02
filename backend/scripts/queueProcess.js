require('dotenv').config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env', quiet: true });
const { client } = require('../queue/client');
const { publishOne, consume } = require('../queue/processing');
const { setTimeout: delay } = require('node:timers/promises');

async function main({ args = process.argv.slice(2), queueFactory = client, loadDatabase = () => require('../models/rel'),
  signals = process, wait = delay, log = record => console.log(JSON.stringify(record)), env = process.env } = {}) {
  const mode = args[0], once = args.includes('--once');
  if (!['publisher', 'worker'].includes(mode) || args.slice(1).some(arg => arg !== '--once')) throw new Error('Invalid queue process arguments');
  const pollMs = Number(env.AZURE_QUEUE_POLL_MS || 1000);
  if (!Number.isSafeInteger(pollMs) || pollMs < 1000 || pollMs > 900000) throw new Error('Invalid AZURE_QUEUE_POLL_MS');
  const idleMax = Number(env.AZURE_QUEUE_IDLE_MAX_MS || pollMs);
  if (!Number.isSafeInteger(idleMax) || idleMax < pollMs || idleMax > 900000) throw new Error('Invalid AZURE_QUEUE_IDLE_MAX_MS');
  const component = `queue-${mode}`, record = fields => log({ component, timestamp: new Date().toISOString(), ...fields });
  const queue = queueFactory();
  if (!queue) { record({ status: 'disabled' }); return; }
  const db = loadDatabase();
  let stopping = false, idle = 0;
  const abort = new AbortController();
  const stop = () => { stopping = true; abort.abort(); };
  signals.once('SIGINT', stop); signals.once('SIGTERM', stop);
  try {
    await db.sequelize.authenticate();
    if (stopping) return;
    record({ status: 'started', mode: once ? 'once' : 'continuous', pollMs });
    do {
      try {
        let worked = false;
        if (mode === 'publisher') {
          const published = await publishOne(db, queue);
          worked = published;
          if (published) record({ status: 'published' });
        }
        else {
          // One message at a time; no batch waiting behind an expiring receipt.
          const result = await queue.receiveMessages({ numberOfMessages: 1, visibilityTimeout: 120 });
          worked = result.receivedMessageItems.length > 0;
          for (const message of result.receivedMessageItems) {
            const status = await consume(db, queue, message);
            record({ status, messageId: message.messageId });
          }
        }
        idle = worked ? 0 : Math.min(idle + 1, 20);
      } catch {
        idle = Math.min(idle + 1, 20);
        record({ status: 'error', errorCode: 'ITERATION_FAILED' });
        if (once) throw new Error('Queue iteration failed');
      }
      if (!once && !stopping) await wait(Math.min(idleMax, pollMs * 2 ** idle), undefined, { signal: abort.signal }).catch(() => {});
    } while (!once && !stopping);
  } finally {
    signals.removeListener('SIGINT', stop); signals.removeListener('SIGTERM', stop);
    await db.sequelize.close();
    record({ status: 'stopped' });
  }
}
if (require.main === module) main().catch(() => { console.error(JSON.stringify({ component: 'queue-process', errorCode: 'START_OR_BATCH_FAILED' })); process.exitCode = 1; });
module.exports = { main };
