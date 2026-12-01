const { ExpoPushProvider } = require('../../notifications/ExpoPushProvider');
describe('Expo HTTP adapter with simulated transport only', () => {
  const previous = process.env.NODE_ENV, token = process.env.EXPO_ACCESS_TOKEN;
  let fetchMock;
  beforeEach(() => {
    process.env.NODE_ENV = 'development'; delete process.env.EXPO_ACCESS_TOKEN;
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ data: [{ status: 'ok', id: 'ticket' }] }) });
  });
  afterEach(() => { process.env.NODE_ENV = previous; if (token === undefined) delete process.env.EXPO_ACCESS_TOKEN; else process.env.EXPO_ACCESS_TOKEN = token; jest.restoreAllMocks(); });
  test('uses Expo endpoint and optional enhanced security only when supplied', async () => {
    const provider = new ExpoPushProvider();
    expect(await provider.send([{ data: { type: 'report_update' } }])).toEqual([{ status: 'ok', id: 'ticket' }]);
    expect(fetchMock.mock.calls[0][0]).toBe('https://exp.host/--/api/v2/push/send');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
    process.env.EXPO_ACCESS_TOKEN = 'synthetic-secret';
    await provider.send([]).catch(() => {});
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer synthetic-secret');
    expect(fetchMock.mock.calls[0][1].signal).toBeDefined();
  });
  test.each([401, 429, 503])('HTTP %i retains retry classification', async status => {
    fetchMock.mockResolvedValue({ ok: false, status });
    await expect(new ExpoPushProvider().send([])).rejects.toMatchObject({ code: `HTTP_${status}`, retryable: status !== 401 });
  });
  test('unknown response and timeout remain ambiguous rather than confirming delivery', async () => {
    fetchMock.mockRejectedValueOnce(new Error('synthetic-sensitive-detail'));
    await expect(new ExpoPushProvider().send([])).rejects.toMatchObject({ code: 'NETWORK_UNKNOWN', ambiguous: true });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ data: [] }) });
    await expect(new ExpoPushProvider().send([{}])).rejects.toMatchObject({ code: 'TICKET_UNKNOWN', ambiguous: true });
  });
  test('receipts handle absent, rejected and successful results without provider message leakage', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: { ok: { status: 'ok' }, bad: { status: 'error', message: 'sensitive', details: { error: 'InvalidCredentials' } } } }) });
    const result = await new ExpoPushProvider().receipts(['ok', 'bad', 'missing']);
    expect(result).toEqual({ ok: { status: 'ok' }, bad: { status: 'error', code: 'InvalidCredentials' }, missing: null });
    expect(fetchMock.mock.calls[0][0]).toBe('https://exp.host/--/api/v2/push/getReceipts');
    expect(JSON.stringify(result)).not.toContain('sensitive');
  });
});
