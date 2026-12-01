const { EventEmitter } = require('events');
const { registerGracefulShutdown } = require('../../utils/gracefulShutdown');
test('SIGTERM drains requests before stopping analytics and database; repeated signals are idempotent', async () => {
  const signals = new EventEmitter(); signals.exit = jest.fn();
  let drained;
  const server = { close: jest.fn(callback => { drained = callback; }) };
  const analyticsWorker = { stop: jest.fn().mockResolvedValue() };
  const sequelize = { close: jest.fn().mockResolvedValue() };
  const stop = registerGracefulShutdown({ signals, server, analyticsWorker, sequelize });
  signals.emit('SIGTERM'); signals.emit('SIGINT');
  expect(server.close).toHaveBeenCalledTimes(1);
  expect(sequelize.close).not.toHaveBeenCalled();
  drained(); await stop();
  expect(analyticsWorker.stop).toHaveBeenCalledTimes(1);
  expect(sequelize.close).toHaveBeenCalledTimes(1);
  expect(signals.listenerCount('SIGTERM')).toBe(0);
});
test('failed analytics cleanup still closes database and sets failure status', async () => {
  const signals = new EventEmitter(); signals.exit = jest.fn();
  const sequelize = { close: jest.fn().mockResolvedValue() };
  await registerGracefulShutdown({ signals, server: { close: callback => callback() },
    analyticsWorker: { stop: jest.fn().mockRejectedValue(new Error('synthetic')) }, sequelize })();
  expect(sequelize.close).toHaveBeenCalledTimes(1);
  expect(signals.exitCode).toBe(1);
});
test('shutdown deadline terminates a stalled HTTP drain', async () => {
  jest.useFakeTimers();
  const signals = new EventEmitter(); signals.exit = jest.fn();
  let drained;
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  const stop = registerGracefulShutdown({ signals, server: { close: callback => { drained = callback; } },
    analyticsWorker: { stop: async () => {} }, sequelize: { close: async () => {} }, timeoutMs: 100 });
  stop(); jest.advanceTimersByTime(100);
  expect(signals.exit).toHaveBeenCalledWith(1);
  drained(); await stop(); log.mockRestore(); jest.useRealTimers();
});
