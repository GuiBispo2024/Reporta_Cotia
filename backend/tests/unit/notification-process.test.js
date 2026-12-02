const { EventEmitter } = require('events');
const { main } = require('../../scripts/processNotifications');
function fixture() {
  const sequelize = { authenticate: jest.fn().mockResolvedValue(), close: jest.fn().mockResolvedValue() };
  const runBatch = jest.fn().mockResolvedValue({ processed: 0 });
  const options = { args: [], env: { PUSH_DELIVERY_ENABLED: 'true', PUSH_IDLE_MAX_MS: '60000' }, signals: new EventEmitter(),
    loadDatabase: jest.fn(() => ({ sequelize })), loadWorker: jest.fn(() => ({ runBatch })), log: jest.fn(), wait: jest.fn().mockImplementation(async () => options.signals.emit('SIGTERM')) };
  return { sequelize, runBatch, options };
}
test('disabled push never loads DB or provider', async () => {
  const { options } = fixture(); options.env.PUSH_DELIVERY_ENABLED = 'false'; await main(options);
  expect(options.loadDatabase).not.toHaveBeenCalled(); expect(options.loadWorker).not.toHaveBeenCalled();
});
test('SIGTERM waits for in-flight batch before closing and suppresses further batches', async () => {
  const { options, runBatch, sequelize } = fixture(); let finish;
  runBatch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const running = main(options); await Promise.resolve(); await Promise.resolve();
  options.signals.emit('SIGTERM'); expect(sequelize.close).not.toHaveBeenCalled();
  finish({ processed: 1 }); await running;
  expect(runBatch).toHaveBeenCalledTimes(1); expect(sequelize.close).toHaveBeenCalledTimes(1); expect(options.signals.listenerCount('SIGTERM')).toBe(0);
});
test('empty polling backs off and aborts waiting on shutdown', async () => {
  const { options } = fixture(); await main(options);
  expect(options.wait).toHaveBeenCalledWith(10000, undefined, expect.anything());
});
test('failed one-shot sets failure status and closes its pool without logging raw errors', async () => {
  const { options, runBatch, sequelize } = fixture(); options.args = ['--once']; runBatch.mockRejectedValue(new Error('secret'));
  await main(options); expect(options.signals.exitCode).toBe(1); expect(sequelize.close).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(options.log.mock.calls)).not.toContain('secret');
});
test('stop during authentication never starts delivery', async () => {
  const { options, runBatch, sequelize } = fixture(); let finish;
  sequelize.authenticate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const running = main(options); options.signals.emit('SIGTERM'); finish(); await running;
  expect(runBatch).not.toHaveBeenCalled(); expect(sequelize.close).toHaveBeenCalledTimes(1);
});
