const { EventEmitter } = require('events');
jest.mock('../../queue/processing', () => ({ publishOne: jest.fn().mockResolvedValue(true), consume: jest.fn().mockResolvedValue('completed') }));
const { publishOne, consume } = require('../../queue/processing');
const { main } = require('../../scripts/queueProcess');
const replay = require('../../scripts/replayQueueEvent');
beforeEach(() => { jest.clearAllMocks(); publishOne.mockResolvedValue(true); consume.mockResolvedValue('completed'); });
function setup(args) {
  const db = { sequelize: { authenticate: jest.fn().mockResolvedValue(), close: jest.fn().mockResolvedValue() } };
  const queue = { receiveMessages: jest.fn().mockResolvedValue({ receivedMessageItems: [{ messageId: 'synthetic-id', popReceipt: 'never-log-this', messageText: 'never-log-this' }] }) };
  const options = { args, queueFactory: jest.fn(() => queue), loadDatabase: jest.fn(() => db), signals: new EventEmitter(), wait: jest.fn().mockResolvedValue(), log: jest.fn(), env: {} };
  return { options, db, queue };
}
test('disabled process does not load database or initialize a worker', async () => {
  const { options } = setup(['publisher', '--once']); options.queueFactory.mockReturnValue(null);
  await main(options); expect(options.loadDatabase).not.toHaveBeenCalled(); expect(options.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'disabled' }));
});
test.each(['publisher', 'worker'])('%s one-shot closes connection and removes handlers', async mode => {
  const { options, db } = setup([mode, '--once']); await main(options);
  expect(db.sequelize.authenticate).toHaveBeenCalledTimes(1); expect(db.sequelize.close).toHaveBeenCalledTimes(1);
  expect(options.signals.listenerCount('SIGTERM')).toBe(0); expect(options.wait).not.toHaveBeenCalled();
  expect(JSON.stringify(options.log.mock.calls)).not.toContain('never-log-this');
  expect(mode === 'publisher' ? publishOne : consume).toHaveBeenCalledTimes(1);
});
test('SIGTERM waits for in-flight publication and starts no further work', async () => {
  const { options, db } = setup(['publisher']); let complete;
  publishOne.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const running = main(options); await Promise.resolve(); await Promise.resolve();
  options.signals.emit('SIGTERM'); expect(db.sequelize.close).not.toHaveBeenCalled();
  complete(true); await running;
  expect(db.sequelize.close).toHaveBeenCalledTimes(1); expect(publishOne).toHaveBeenCalledTimes(1);
});
test('SIGTERM during authentication prevents the first processing attempt', async () => {
  const { options, db } = setup(['publisher']); let authenticate;
  db.sequelize.authenticate.mockImplementationOnce(() => new Promise(resolve => { authenticate = resolve; }));
  const running = main(options); options.signals.emit('SIGTERM'); authenticate(); await running;
  expect(publishOne).not.toHaveBeenCalled(); expect(db.sequelize.close).toHaveBeenCalledTimes(1);
});
test('one-shot failure propagates safely and always closes the pool', async () => {
  const { options, db } = setup(['worker', '--once']); consume.mockRejectedValueOnce(new Error('private connection string'));
  await expect(main(options)).rejects.toThrow('Queue iteration failed');
  expect(JSON.stringify(options.log.mock.calls)).not.toContain('private connection'); expect(db.sequelize.close).toHaveBeenCalled();
});
test('invalid mode fails before any database or Azure action', async () => {
  const { options } = setup(['invalid']); await expect(main(options)).rejects.toThrow('Invalid queue process');
  expect(options.queueFactory).not.toHaveBeenCalled(); expect(options.loadDatabase).not.toHaveBeenCalled();
});
test('continuous process applies the configured polling interval', async () => {
  const { options } = setup(['worker']); options.env.AZURE_QUEUE_POLL_MS = '60000';
  options.wait.mockImplementationOnce(async () => { options.signals.emit('SIGTERM'); });
  await main(options); expect(options.wait).toHaveBeenCalledWith(60000, undefined, expect.anything());
});
test('replay requires explicit confirmation before loading the database', async () => {
  const loadDatabase = jest.fn();
  await expect(replay.main({ args: ['synthetic-id'], loadDatabase })).rejects.toThrow('confirm-replay'); expect(loadDatabase).not.toHaveBeenCalled();
});
test('empty queue uses bounded idle backoff', async () => {
  const { options, queue } = setup(['worker']); options.env = { AZURE_QUEUE_POLL_MS: '1000', AZURE_QUEUE_IDLE_MAX_MS: '60000' };
  queue.receiveMessages.mockResolvedValue({ receivedMessageItems: [] });
  options.wait.mockImplementation(async () => { options.signals.emit('SIGTERM'); });
  await main(options); expect(options.wait).toHaveBeenCalledWith(2000, undefined, expect.anything());
});
