import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import * as SecureStore from 'expo-secure-store';
import { clearPushBinding, detachPushOnLogout, installationId, loadPushBinding, savePushBinding, preparePushAuthorization, preparePushAccount, confirmPushAuthorization, type PushBinding } from '../src/services/pushStorage';
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'd5b106a6-88a1-4bdb-bf68-a82feb696921' }));
jest.mock('../src/config/environment', () => ({ getEnvironment: () => ({ appEnv: 'development', apiBaseUrl: 'https://api.invalid' }) }));
const values = new Map<string, string>(); const raw = axios.create(); const mock = new MockAdapter(raw);
const binding: PushBinding = { apiBaseUrl: 'https://api.invalid', userId: 1, deviceId: 'e5b106a6-88a1-4bdb-bf68-a82feb696921', installationId: 'd5b106a6-88a1-4bdb-bf68-a82feb696921', version: 1, expoPushToken: 'ExpoPushToken[abc123456789]', platform: 'ios', enabled: true, pendingRemoval: false };
beforeEach(() => {
  jest.clearAllMocks();
  values.clear(); mock.reset();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => values.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { values.set(key, value); });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { values.delete(key); });
});
afterAll(() => mock.restore());
test('capacidade persistida antes do registro permite logout após expiração sem access token', async () => {
  const revocationKey = await preparePushAuthorization(1, binding.installationId);
  await savePushBinding({ ...binding, revocationKey }); mock.onPost('notifications/revoke').reply(204);
  expect(await detachPushOnLogout(raw, undefined, 1, binding.apiBaseUrl)).toBe(true);
  expect(mock.history.delete).toHaveLength(0);
  expect(mock.history.post[0]?.headers?.Authorization).toBeUndefined();
  expect(JSON.parse(mock.history.post[0]!.data)).toEqual({ installationId: binding.installationId, revocationKey });
  expect(await loadPushBinding()).toBeNull();
});
test('troca de conta bloqueada enquanto revogação offline permanece pendente', async () => {
  const revocationKey = await preparePushAuthorization(1, binding.installationId);
  await savePushBinding({ ...binding, revocationKey }); mock.onPost('notifications/revoke').networkError();
  expect(await detachPushOnLogout(raw, undefined, 1, binding.apiBaseUrl)).toBe(false);
  await expect(preparePushAccount(raw, 'new-account-token', 2, binding.apiBaseUrl)).rejects.toThrow('desativar');
  expect(await loadPushBinding()).toMatchObject({ userId: 1, enabled: false, pendingRemoval: true });
  mock.onPost('notifications/revoke').reply(204);
  await expect(preparePushAccount(raw, 'new-account-token', 2, binding.apiBaseUrl)).resolves.toBeUndefined();
  expect(await loadPushBinding()).toBeNull();
});
test('tentativas sem confirmação preservam todas as capacidades; confirmação compacta o diário', async () => {
  await preparePushAuthorization(1, binding.installationId, 'a'.repeat(64));
  await preparePushAuthorization(1, binding.installationId, 'b'.repeat(64));
  const stored = JSON.parse(values.get('reporta-push-revocation-development')!);
  expect(stored.keys).toEqual(['a'.repeat(64), 'b'.repeat(64)]);
  await confirmPushAuthorization('a'.repeat(64));
  expect(JSON.parse(values.get('reporta-push-revocation-development')!).keys).toHaveLength(2);
  await confirmPushAuthorization('b'.repeat(64));
  expect(JSON.parse(values.get('reporta-push-revocation-development')!).keys).toEqual(['b'.repeat(64)]);
});
test('falha ao persistir tombstone não impede revogação de uma capacidade conhecida', async () => {
  const revocationKey = await preparePushAuthorization(1, binding.installationId);
  await savePushBinding({ ...binding, revocationKey });
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('storage'));
  mock.onPost('notifications/revoke').reply(204);
  expect(await detachPushOnLogout(raw, undefined, 1, binding.apiBaseUrl)).toBe(true);
  expect(mock.history.post).toHaveLength(1);
  expect(await loadPushBinding()).toBeNull();
});
test('troca de conta cancelada durante leitura não revoga a conta atual', async () => {
  const revocationKey = await preparePushAuthorization(1, binding.installationId);
  await savePushBinding({ ...binding, revocationKey });
  let active = true, release!: (value: string | null) => void;
  jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const pending = preparePushAccount(raw, 'new-account-token', 2, binding.apiBaseUrl, () => active);
  await Promise.resolve(); await Promise.resolve();
  active = false; release(JSON.stringify({ ...binding, revocationKey }));
  await expect(pending).rejects.toMatchObject({ code: 'PUSH_CANCELLED' });
  expect(mock.history.post).toHaveLength(0); expect(await loadPushBinding()).toMatchObject({ userId: 1, enabled: true });
});
test('diário não transporta capacidade de revogação para outro destino de API', async () => {
  await preparePushAuthorization(1, binding.installationId, 'a'.repeat(64));
  const stored = JSON.parse(values.get('reporta-push-revocation-development')!);
  values.set('reporta-push-revocation-development', JSON.stringify({ ...stored, apiBaseUrl: 'https://other.invalid' }));
  await preparePushAuthorization(1, binding.installationId, 'b'.repeat(64));
  expect(JSON.parse(values.get('reporta-push-revocation-development')!).keys).toEqual(['b'.repeat(64)]);
});
test('logout offline persiste cancelamento sem guardar credencial da conta', async () => {
  await savePushBinding(binding); mock.onDelete().networkError();
  await detachPushOnLogout(raw, 'old-access', 1, binding.apiBaseUrl);
  expect(await loadPushBinding()).toMatchObject({ enabled: false, pendingRemoval: true }); expect(JSON.stringify([...values])).not.toContain('old-access');
  expect(mock.history.delete[0]!.headers?.['If-Match']).toBe('1');
});
test('limpeza tardia não apaga nova conta ou versão', async () => {
  await savePushBinding({ ...binding, userId: 2, version: 2 }); await clearPushBinding(binding);
  expect(await loadPushBinding()).toMatchObject({ userId: 2, version: 2 });
});
test('logout remove apenas vínculo do próprio ambiente e conta', async () => {
  await savePushBinding(binding); mock.onDelete().reply(204);
  await detachPushOnLogout(raw, 'token', 2, binding.apiBaseUrl); expect(mock.history.delete).toHaveLength(0);
  await detachPushOnLogout(raw, 'token', 1, binding.apiBaseUrl); expect(await loadPushBinding()).toBeNull();
});
test('instalação é estável e armazenamento corrompido não quebra autenticação', async () => {
  expect(await installationId()).toBe(await installationId()); values.set('reporta-push-development', '{'); expect(await loadPushBinding()).toBeNull();
});

test('leitura SecureStore pendente expira e não bloqueia leituras seguintes', async () => {
  jest.useFakeTimers(); let finish!: (value: string | null) => void;
  jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = loadPushBinding().catch(error => error);
  await jest.advanceTimersByTimeAsync(8001);
  expect((await pending).code).toBe('PUSH_TIMEOUT');
  expect(await loadPushBinding()).toBeNull();
  finish(JSON.stringify(binding)); await Promise.resolve();
  jest.useRealTimers();
});

test('clear tardio não exclui vínculo e escrita pendente impede escritas concorrentes', async () => {
  jest.useFakeTimers(); let finishRead!: (value: string) => void;
  jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
  const clearing = clearPushBinding(binding).catch(error => error);
  await jest.advanceTimersByTimeAsync(8001); expect((await clearing).code).toBe('PUSH_TIMEOUT');
  finishRead(JSON.stringify(binding)); await jest.advanceTimersByTimeAsync(0);
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  let finishWrite!: () => void;
  jest.mocked(SecureStore.setItemAsync).mockImplementationOnce(() => new Promise(resolve => { finishWrite = resolve; }));
  const saving = savePushBinding(binding).catch(error => error);
  await jest.advanceTimersByTimeAsync(8001); expect((await saving).code).toBe('PUSH_TIMEOUT');
  await expect(savePushBinding({ ...binding, userId: 2 })).rejects.toMatchObject({ code: 'PUSH_STORAGE_BUSY' });
  finishWrite(); await jest.advanceTimersByTimeAsync(0);
  await savePushBinding({ ...binding, userId: 2 });
  expect(await loadPushBinding()).toMatchObject({ userId: 2 });
  jest.useRealTimers();
});
