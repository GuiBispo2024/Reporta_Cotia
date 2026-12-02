const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { jobs, validateWebJobs } = require('./backend-webjobs.cjs');
const { main } = require('../../backend/scripts/webjob');
test('all three continuous jobs have LF launchers and singleton/grace settings', () => {
  assert.equal(validateWebJobs(path.resolve('backend'), { executable: false }), 3);
});
for (const name of jobs) test(`${name}: disabled stays idle without database or SDK; SIGTERM cleans up`, async () => {
  const signals = new EventEmitter(); let loaded = false, cleared = false, waits = 0;
  await main({ name, env: {}, signals, log: () => {}, loadQueue: () => { loaded = true; }, loadNotifications: () => { loaded = true; },
    watch: () => 1, unwatch: () => { cleared = true; }, wait: async () => { waits++; signals.emit('SIGTERM'); } });
  assert.equal(loaded, false); assert.equal(waits, 1); assert.equal(cleared, true); assert.equal(signals.listenerCount('SIGTERM'), 0);
});
test('shutdown file triggers the same SIGTERM path', async () => {
  const signals = new EventEmitter(); let tick, requested = false, stopped = 0;
  signals.on('SIGTERM', () => { stopped++; });
  await main({ name: 'queue-worker', env: { WEBJOBS_SHUTDOWN_FILE: 'synthetic' }, signals, exists: () => requested,
    watch: callback => { tick = callback; return 1; }, unwatch: () => {}, log: () => {}, loadQueue: () => { throw Error('must not load'); },
    wait: async () => { requested = true; tick(); } });
  assert.equal(stopped, 1); assert.equal(signals.listenerCount('SIGTERM'), 1);
});
test('enabled launch routes correct entrypoints and scopes a one-connection pool without modifying flags', async () => {
  for (const name of jobs) {
    const env = { AZURE_QUEUE_ENABLED: 'true', PUSH_DELIVERY_ENABLED: 'true', DB_POOL_MAX: '5' };
    let called = false;
    const runner = { main: async options => {
      called = true; assert.equal(options.env.DB_POOL_MAX, '1'); assert.equal(options.env.DB_POOL_MIN, '0');
      assert.deepEqual(options.args, name === 'notifications-worker' ? [] : [name === 'queue-worker' ? 'worker' : 'publisher']);
    } };
    await main({ name, env, signals: new EventEmitter(), watch: () => 1, unwatch: () => {}, log: () => {}, loadQueue: () => runner, loadNotifications: () => runner });
    assert.equal(called, true); assert.equal(env.DB_POOL_MAX, '5'); assert.equal(env.AZURE_QUEUE_ENABLED, 'true');
  }
});
test('missing identity endpoint in Azure fails before loading a queue worker', async () => {
  await assert.rejects(main({ name: 'queue-publisher', env: { AZURE_QUEUE_ENABLED: 'true', WEBSITE_INSTANCE_ID: 'synthetic' },
    signals: new EventEmitter(), watch: () => 1, unwatch: () => {}, log: () => {}, loadQueue: () => { throw Error('must not load'); } }), /MANAGED_IDENTITY/);
});
