require('dotenv').config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env', quiet: true });
const { randomUUID } = require('crypto');
const { parse } = require('../queue/events');
async function main({ args = process.argv.slice(2), loadDatabase = () => require('../models/rel'), log = console.log } = {}) {
  if (args.length !== 2 || args[1] !== '--confirm-replay' || !/^[A-Za-z0-9_-]{1,128}$/.test(args[0])) throw new Error('Replay requires a message ID and --confirm-replay');
  const db = loadDatabase();
  try {
    const row = await db.DenunciaQuarantine.findByPk(args[0]);
    if (!row?.event) throw new Error('No valid event to replay');
    const event = parse(JSON.stringify(row.event));
    // New identity makes intentional reprocessing distinct from duplicate delivery.
    event.eventId = randomUUID(); event.occurredAt = new Date().toISOString();
    await db.DenunciaOutbox.create({ id: event.eventId, payload: event });
    log(JSON.stringify({ component: 'queue-replay', status: 'queued', eventId: event.eventId, timestamp: new Date().toISOString() }));
  } finally { await db.sequelize.close(); }
}
if (require.main === module) main().catch(() => { console.error(JSON.stringify({ component: 'queue-replay', errorCode: 'REPLAY_FAILED' })); process.exitCode = 1; });
module.exports = { main };
