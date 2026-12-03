import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import { ApiError } from '../src/utils/ApiError';
import { PushNotificationProvider, usePushNotifications } from '../src/context/PushNotificationContext';
import { useAuth } from '../src/context/AuthContext';
import * as api from '../src/services/notificationService';
import * as storage from '../src/services/pushStorage';
import * as native from 'expo-notifications';
jest.mock('../src/context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../src/config/environment', () => ({ getEnvironment: () => ({ appEnv: 'development', apiBaseUrl: 'http://localhost:5000' }) }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { executionEnvironment: 'bare', easConfig: { projectId: 'e5b106a6-88a1-4bdb-bf68-a82feb696921' } } }));
jest.mock('../src/services/pushStorage', () => ({ loadPushBinding: jest.fn(), savePushBinding: jest.fn(), clearPushBinding: jest.fn(), installationId: jest.fn(), preparePushAuthorization: jest.fn(), confirmPushAuthorization: jest.fn(), revokePushAuthorization: jest.fn(), revokePreparedPush: jest.fn() }));
jest.mock('../src/services/notificationService', () => ({ ...jest.requireActual('../src/services/notificationService'), getPushInstallation: jest.fn(), getPushPreferences: jest.fn(), registerPushDevice: jest.fn(), removePushDevice: jest.fn(), setPushPreference: jest.fn() }));
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'default', AndroidImportance: { DEFAULT: 3, NONE: 0 }, IosAuthorizationStatus: { PROVISIONAL: 3 },
  getNotificationChannelAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(), getPermissionsAsync: jest.fn(), requestPermissionsAsync: jest.fn(), getExpoPushTokenAsync: jest.fn(), getDevicePushTokenAsync: jest.fn(),
  dismissAllNotificationsAsync: jest.fn().mockResolvedValue(undefined), clearLastNotificationResponse: jest.fn(), getLastNotificationResponse: jest.fn(), setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })), addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
}));
const id = 'e5b106a6-88a1-4bdb-bf68-a82feb696921';
const device = { id, version: 1, platform: 'android' as const, enabled: true, lastSeenAt: new Date().toISOString() };
let auth: ReturnType<typeof useAuth>;
beforeEach(() => {
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.clearAllMocks(); jest.replaceProperty(Platform, 'OS', 'android');
  auth = { user: { id: 1 } } as any; jest.mocked(useAuth).mockImplementation(() => auth);
  jest.mocked(storage.loadPushBinding).mockResolvedValue(null); jest.mocked(storage.installationId).mockResolvedValue(id);
  jest.mocked(storage.savePushBinding).mockResolvedValue(undefined);
  jest.mocked(storage.preparePushAuthorization).mockResolvedValue('a'.repeat(64));
  jest.mocked(storage.confirmPushAuthorization).mockResolvedValue(undefined);
  jest.mocked(storage.revokePreparedPush).mockResolvedValue(undefined);
  jest.mocked(storage.revokePushAuthorization).mockResolvedValue(undefined);
  jest.mocked(api.getPushInstallation).mockResolvedValue(null);
  jest.mocked(api.getPushPreferences).mockResolvedValue({ enabled: true, devices: [device] });
  jest.mocked(api.registerPushDevice).mockResolvedValue(device);
  jest.mocked(native.getPermissionsAsync).mockResolvedValue({ granted: false } as any);
  jest.mocked(native.getNotificationChannelAsync).mockResolvedValue({ importance: 3 } as any);
  jest.mocked(native.requestPermissionsAsync).mockResolvedValue({ granted: true } as any);
  jest.mocked(native.getExpoPushTokenAsync).mockResolvedValue({ data: 'ExpoPushToken[abc123456789]', type: 'expo' });
  jest.mocked(native.getDevicePushTokenAsync).mockResolvedValue({ data: 'synthetic-native-token', type: 'android' });
  jest.mocked(native.getLastNotificationResponse).mockReturnValue(null);
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
const wrapper = ({ children }: any) => <PushNotificationProvider>{children}</PushNotificationProvider>;
test('vínculo legado exige nova ativação explícita para autorização persistente', async () => {
  jest.mocked(storage.loadPushBinding).mockResolvedValue({ apiBaseUrl: 'http://localhost:5000', userId: 1, installationId: id, deviceId: id, version: 1, expoPushToken: 'old', platform: 'android', enabled: true, pendingRemoval: false });
  const view = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(view.result.current.message).toContain('Ative novamente'));
  expect(api.registerPushDevice).not.toHaveBeenCalled(); expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
});
test('visitante com consentimento persistente pode ver mensagem genérica; detalhes continuam dependentes de login', async () => {
  auth = { user: null } as any;
  jest.mocked(storage.loadPushBinding).mockResolvedValue({ apiBaseUrl: 'http://localhost:5000', userId: 1, installationId: id, deviceId: id, version: 1, expoPushToken: 'old', platform: 'android', enabled: true, pendingRemoval: false, revocationKey: 'a'.repeat(64) });
  renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(native.setNotificationHandler).toHaveBeenCalled());
  const handler = jest.mocked(native.setNotificationHandler).mock.calls.at(-1)![0]!;
  await waitFor(async () => expect(await handler.handleNotification({} as any)).toMatchObject({ shouldShowBanner: true }));
  expect(api.registerPushDevice).not.toHaveBeenCalled();
});
test('desativação revoga também registro pendente sem binding confirmado', async () => {
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.busy).toBe(false));
  await act(() => view.result.current.disable());
  expect(storage.revokePreparedPush).toHaveBeenCalledWith(expect.anything(), 1, 'http://localhost:5000');
  expect(view.result.current.busy).toBe(false);
});
test('inicialização não pede permissão; ativação explícita cria canal antes do pedido', async () => {
  const { result } = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  expect(native.requestPermissionsAsync).not.toHaveBeenCalled(); expect(api.registerPushDevice).not.toHaveBeenCalled();
  await act(() => result.current.enable());
  expect(jest.mocked(native.setNotificationChannelAsync).mock.invocationCallOrder[0]!).toBeLessThan(jest.mocked(native.requestPermissionsAsync).mock.invocationCallOrder[0]!);
  expect(api.registerPushDevice).toHaveBeenCalledWith(undefined, expect.objectContaining({ consent: true, expoPushToken: 'ExpoPushToken[abc123456789]' }), 1, expect.any(AbortSignal));
  expect(result.current.enabled).toBe(true);
  expect(JSON.stringify(jest.mocked(console.info).mock.calls)).not.toMatch(/abc123456789|synthetic-native-token/);
});

test('falha de configuração Firebase orienta atualizar o aplicativo sem atribuir erro à conexão', async () => {
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  jest.mocked(native.getExpoPushTokenAsync).mockRejectedValue(new Error('Default FirebaseApp is not initialized'));
  await act(() => result.current.enable());
  expect(result.current.enabled).toBe(false);
  expect(result.current.message).toContain('configuração do serviço');
  expect(result.current.message).not.toContain('conexão');
  expect(api.registerPushDevice).not.toHaveBeenCalled();
});
test('permissão negada e rede indisponível têm mensagem sem falso sucesso', async () => {
  const { result } = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  jest.mocked(native.requestPermissionsAsync).mockResolvedValue({ granted: false } as any);
  await act(() => result.current.enable()); expect(api.registerPushDevice).not.toHaveBeenCalled(); expect(result.current.message).toContain('Permissão desativada');
  jest.mocked(api.getPushPreferences).mockRejectedValue(new Error('network'));
  await act(() => result.current.refresh()); expect(result.current.message).toContain('conexão'); expect(result.current.enabled).toBe(false);
});
test('visitante nunca registra dispositivo; cold start aceita somente evento válido uma vez', async () => {
  auth = { user: null } as any;
  jest.mocked(native.getLastNotificationResponse).mockReturnValue({ actionIdentifier: 'default', notification: { request: { content: { data: { type: 'report_update', eventId: id, denunciaId: 999 } } } } } as any);
  const { result } = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(result.current.pendingEvent).toBe(id));
  await act(() => result.current.enable()); expect(api.getPushPreferences).not.toHaveBeenCalled(); expect(api.registerPushDevice).not.toHaveBeenCalled();
  await act(() => result.current.consumeEvent(id)); expect(result.current.pendingEvent).toBeNull(); expect(native.clearLastNotificationResponse).toHaveBeenCalled();
  await act(async () => { jest.mocked(native.addNotificationResponseReceivedListener).mock.calls[0]![0](native.getLastNotificationResponse()!); });
  expect(result.current.pendingEvent).toBeNull();
});
test('rotação usa token Expo renovado e não token FCM recebido pelo listener', async () => {
  jest.mocked(storage.loadPushBinding).mockResolvedValue({ apiBaseUrl: 'http://localhost:5000', userId: 1, installationId: id, deviceId: id, version: 1, expoPushToken: 'old', platform: 'android', enabled: true, pendingRemoval: false, revocationKey: 'a'.repeat(64) });
  jest.mocked(api.getPushPreferences).mockResolvedValue({ enabled: true, devices: [device] });
  jest.mocked(native.getPermissionsAsync).mockResolvedValue({ granted: true } as any);
  const { result } = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(result.current.enabled).toBe(true));
  const callback = jest.mocked(native.addPushTokenListener).mock.calls[0]![0];
  await act(async () => { callback({ type: 'android', data: 'native-fcm-token' }); });
  await waitFor(() => expect(api.registerPushDevice).toHaveBeenCalledTimes(2));
  expect(JSON.stringify(jest.mocked(api.registerPushDevice).mock.calls)).not.toContain('native-fcm-token'); expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
});
test('desativação global usa endpoint próprio e logout suprime exibição em foreground', async () => {
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  await act(() => view.result.current.disable(true)); expect(api.setPushPreference).toHaveBeenCalledWith(undefined, false, 1, expect.any(AbortSignal));
  auth = { user: null } as any; view.rerender({});
  const handler = jest.mocked(native.setNotificationHandler).mock.calls.find(call => call[0])?.[0];
  expect(await handler?.handleNotification({} as any)).toMatchObject({ shouldShowBanner: false, shouldShowList: false });
});
test('iOS com permissão provisória permite ativar; limpeza remove handler', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.mocked(native.getPermissionsAsync).mockResolvedValue({ granted: false, ios: { status: 3 } } as any);
  jest.mocked(native.requestPermissionsAsync).mockResolvedValue({ granted: false, ios: { status: 3 } } as any);
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  await act(() => view.result.current.enable()); expect(view.result.current.enabled).toBe(true); expect(native.setNotificationChannelAsync).not.toHaveBeenCalled();
  view.unmount(); expect(jest.mocked(native.setNotificationHandler).mock.calls.at(-1)?.[0]).toBeNull();
});
test('vínculo da conta anterior é transferido desativado e removido antes de nova ativação', async () => {
  jest.mocked(storage.loadPushBinding).mockResolvedValue({ apiBaseUrl: 'http://localhost:5000', userId: 2, installationId: id, deviceId: id, version: 1, expoPushToken: 'old', platform: 'android', enabled: true, pendingRemoval: false, revocationKey: 'a'.repeat(64) });
  jest.mocked(api.registerPushDevice).mockResolvedValue({ ...device, enabled: false, version: 2 });
  renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(api.removePushDevice).toHaveBeenCalledWith(undefined, id, 2, 1, expect.any(AbortSignal)));
  expect(api.registerPushDevice).toHaveBeenCalledWith(undefined, expect.objectContaining({ consent: false }), 1, expect.any(AbortSignal)); expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
});

test.each(['expo-go', 'project-id'])('%s impede registro nativo e explica configuração incompatível', async kind => {
  if (kind === 'expo-go') jest.replaceProperty(Constants, 'executionEnvironment', 'storeClient' as any);
  else jest.replaceProperty(Constants, 'easConfig', { projectId: 'invalid' } as any);
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  await act(() => result.current.enable());
  expect(result.current.supported).toBe(false);
  expect(result.current.message).toContain(kind === 'expo-go' ? 'Expo Go' : 'identificador Expo');
  expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
});

test('canal bloqueado pelo Android impede falso sucesso e novo registro', async () => {
  jest.mocked(native.getNotificationChannelAsync).mockResolvedValue({ importance: 0 } as any);
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  await act(() => result.current.enable());
  expect(result.current.enabled).toBe(false);
  expect(result.current.message).toContain('canal');
  expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(api.registerPushDevice).not.toHaveBeenCalled();
});

test('permissão concedida só habilita após confirmação do backend', async () => {
  let finish!: (value: typeof device) => void;
  jest.mocked(api.registerPushDevice).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  let activating!: Promise<void>;
  act(() => { activating = result.current.enable(); });
  await waitFor(() => expect(api.registerPushDevice).toHaveBeenCalled());
  expect(result.current.enabled).toBe(false);
  await act(async () => { finish(device); await activating; });
  expect(result.current.enabled).toBe(true);
});

test('falha após registro não mantém indicação antiga de ativação', async () => {
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  await act(() => result.current.enable());
  expect(result.current.enabled).toBe(true);
  jest.mocked(api.getPushPreferences).mockRejectedValueOnce(new ApiError('Entre na sua conta para continuar.', 'SESSION_EXPIRED', 401));
  await act(() => result.current.refresh());
  expect(result.current.enabled).toBe(false);
  expect(result.current.message).toContain('Entre');
});

test('preferência desativada durante registro não produz confirmação de sucesso', async () => {
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  jest.mocked(api.getPushPreferences).mockResolvedValue({ enabled: false, devices: [{ ...device, enabled: false, version: 2 }] });
  await act(() => result.current.enable());
  expect(api.registerPushDevice).toHaveBeenCalled();
  expect(result.current.enabled).toBe(false);
  expect(result.current.message).not.toContain('ativadas neste aparelho');
});

test('armazenamento indisponível compensa registro e não acusa falha de rede', async () => {
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  jest.mocked(storage.savePushBinding).mockRejectedValueOnce(new Error('storage'));
  await act(() => result.current.enable());
  expect(storage.revokePushAuthorization).toHaveBeenCalledWith(expect.anything(), { installationId: id, revocationKey: 'a'.repeat(64) }, 1);
  expect(result.current.enabled).toBe(false);
  expect(result.current.message).toContain('salvar');
});

test.each(['token', 'api'])('falha de %s não habilita aparelho nem apresenta sucesso', async kind => {
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  if (kind === 'token') jest.mocked(native.getExpoPushTokenAsync).mockResolvedValueOnce({ data: '', type: 'expo' });
  else jest.mocked(api.registerPushDevice).mockRejectedValueOnce(new ApiError('Registro rejeitado.', 'VALIDATION_ERROR', 400));
  await act(() => result.current.enable());
  expect(result.current.enabled).toBe(false);
  expect(result.current.message).toContain(kind === 'token' ? 'gerar o registro' : 'Registro rejeitado');
  if (kind === 'token') expect(api.registerPushDevice).not.toHaveBeenCalled();
});

test('retorno das configurações revalida permissão e remove vínculo bloqueado', async () => {
  const listener = jest.spyOn(AppState, 'addEventListener');
  const { result } = renderHook(usePushNotifications, { wrapper });
  await waitFor(() => expect(api.getPushPreferences).toHaveBeenCalled());
  await act(() => result.current.enable());
  jest.mocked(storage.loadPushBinding).mockResolvedValue({ apiBaseUrl: 'http://localhost:5000', userId: 1, installationId: id, deviceId: id, version: 1, expoPushToken: 'old', platform: 'android', enabled: true, pendingRemoval: false, revocationKey: 'a'.repeat(64) });
  jest.mocked(api.getPushPreferences).mockResolvedValue({ enabled: true, devices: [device] });
  jest.mocked(native.getPermissionsAsync).mockResolvedValue({ granted: false } as any);
  await act(async () => { listener.mock.calls[0]![1]('active'); });
  await waitFor(() => expect(api.removePushDevice).toHaveBeenCalledWith(undefined, id, 1, 1, expect.any(AbortSignal)));
  expect(storage.savePushBinding).toHaveBeenCalledWith(expect.objectContaining({ pendingRemoval: true, enabled: false }), expect.any(Function));
  expect(result.current.enabled).toBe(false);
});

test('token Expo que nunca retorna libera busy; resultado tardio não registra dispositivo e permite retry', async () => {
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.busy).toBe(false));
  let finish!: (value: { data: string; type: 'expo' }) => void;
  jest.mocked(native.getExpoPushTokenAsync).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  jest.useFakeTimers(); let operation!: Promise<void>;
  act(() => { operation = view.result.current.enable(); });
  await waitFor(() => expect(native.getExpoPushTokenAsync).toHaveBeenCalled());
  await act(async () => { await jest.advanceTimersByTimeAsync(20001); await operation; });
  expect(view.result.current.busy).toBe(false); expect(view.result.current.message).toContain('Expo');
  await act(async () => { finish({ data: 'ExpoPushToken[late123456789]', type: 'expo' }); });
  expect(api.registerPushDevice).not.toHaveBeenCalled();
  await act(() => view.result.current.enable()); expect(view.result.current.enabled).toBe(true);
});

test.each(['storage', 'preferences', 'channel', 'fcm'])('Promise pendente em %s não mantém carregamento infinito', async stage => {
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.busy).toBe(false));
  const pending = () => new Promise<any>(() => {});
  if (stage === 'storage') jest.mocked(storage.loadPushBinding).mockImplementationOnce(pending);
  if (stage === 'preferences') jest.mocked(api.getPushPreferences).mockImplementationOnce(pending);
  if (stage === 'channel') jest.mocked(native.setNotificationChannelAsync).mockImplementationOnce(pending);
  if (stage === 'fcm') jest.mocked(native.getDevicePushTokenAsync).mockImplementationOnce(pending);
  jest.useFakeTimers(); let operation!: Promise<void>;
  act(() => { operation = view.result.current.enable(); });
  await act(async () => { await jest.advanceTimersByTimeAsync(60001); await operation; });
  expect(view.result.current.busy).toBe(false); expect(view.result.current.enabled).toBe(false);
  expect(api.registerPushDevice).not.toHaveBeenCalled();
});

test('eventos automáticos e cliques repetidos são coalescidos durante ativação', async () => {
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.busy).toBe(false));
  let finish!: (value: { data: string; type: 'expo' }) => void;
  jest.mocked(native.getExpoPushTokenAsync).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  let first!: Promise<void>, second!: Promise<void>;
  act(() => { first = view.result.current.enable(); second = view.result.current.enable(); });
  expect(first).toBe(second);
  await waitFor(() => expect(native.getExpoPushTokenAsync).toHaveBeenCalled());
  const callback = jest.mocked(native.addPushTokenListener).mock.calls[0]![0];
  act(() => { callback({ type: 'android', data: 'never-log-native' }); callback({ type: 'android', data: 'never-log-native' }); });
  await act(async () => { finish({ data: 'ExpoPushToken[abc123456789]', type: 'expo' }); await first; });
  expect(api.registerPushDevice).toHaveBeenCalledTimes(1);
});

test.each(['logout', 'account', 'disable'])('%s cancela obtenção de token e impede registro tardio', async change => {
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.busy).toBe(false));
  let finish!: (value: { data: string; type: 'expo' }) => void;
  jest.mocked(native.getExpoPushTokenAsync).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  let operation!: Promise<void>; act(() => { operation = view.result.current.enable(); });
  await waitFor(() => expect(native.getExpoPushTokenAsync).toHaveBeenCalled());
  if (change === 'disable') await act(() => view.result.current.disable());
  else { auth = { ...auth, user: change === 'logout' ? null : { id: 2 } } as any; view.rerender({}); }
  await act(async () => { finish({ data: 'ExpoPushToken[late123456789]', type: 'expo' }); await operation; });
  await waitFor(() => expect(view.result.current.busy).toBe(false));
  expect(view.result.current.enabled).toBe(false); expect(api.registerPushDevice).not.toHaveBeenCalled();
});

test('registro API tardio é compensado por versão e não salva vínculo nem ativa a UI', async () => {
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.busy).toBe(false));
  let finish!: (value: typeof device) => void;
  jest.mocked(api.registerPushDevice).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  jest.useFakeTimers(); let operation!: Promise<void>; act(() => { operation = view.result.current.enable(); });
  await waitFor(() => expect(api.registerPushDevice).toHaveBeenCalled());
  await act(async () => { await jest.advanceTimersByTimeAsync(15001); await operation; });
  await act(async () => { finish(device); });
  expect(view.result.current.busy).toBe(false); expect(view.result.current.enabled).toBe(false);
  expect(storage.savePushBinding).not.toHaveBeenCalled(); expect(storage.revokePushAuthorization).toHaveBeenCalledWith(expect.anything(), { installationId: id, revocationKey: 'a'.repeat(64) }, 1);
});
test('expiração e nova autenticação durante registro não revogam consentimento em resposta tardia', async () => {
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.busy).toBe(false));
  let finish!: (value: typeof device) => void;
  jest.mocked(api.registerPushDevice).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  let operation!: Promise<void>; act(() => { operation = view.result.current.enable(); });
  await waitFor(() => expect(api.registerPushDevice).toHaveBeenCalled());
  auth = { ...auth, user: null } as any; view.rerender({});
  await act(async () => { await Promise.resolve(); });
  auth = { ...auth, user: { id: 1 }, sessionId: 'new-session' } as any; view.rerender({});
  await act(async () => { finish(device); await operation; });
  expect(storage.revokePushAuthorization).not.toHaveBeenCalled();
  expect(storage.savePushBinding).not.toHaveBeenCalled();
  expect(view.result.current.busy).toBe(false);
});

test('desativação global não tenta remover novamente a versão antiga já desativada pelo backend', async () => {
  jest.mocked(storage.loadPushBinding).mockResolvedValue({ apiBaseUrl: 'http://localhost:5000', userId: 1, installationId: id, deviceId: id, version: 1, expoPushToken: 'old', platform: 'android', enabled: true, pendingRemoval: false, revocationKey: 'a'.repeat(64) });
  jest.mocked(native.getPermissionsAsync).mockResolvedValue({ granted: true } as any);
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.enabled).toBe(true));
  jest.mocked(api.removePushDevice).mockClear();
  jest.mocked(api.getPushPreferences).mockResolvedValue({ enabled: false, devices: [{ ...device, enabled: false, version: 2 }] });
  await act(() => view.result.current.disable(true));
  expect(api.setPushPreference).toHaveBeenCalled(); expect(api.removePushDevice).not.toHaveBeenCalled();
  expect(view.result.current.busy).toBe(false); expect(view.result.current.message).toContain('desativadas');
});

test('falha do armazenamento não impede tentativa de revogar consentimento no servidor', async () => {
  jest.mocked(storage.loadPushBinding).mockResolvedValue({ apiBaseUrl: 'http://localhost:5000', userId: 1, installationId: id, deviceId: id, version: 1, expoPushToken: 'old', platform: 'android', enabled: true, pendingRemoval: false, revocationKey: 'a'.repeat(64) });
  jest.mocked(native.getPermissionsAsync).mockResolvedValue({ granted: true } as any);
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(view.result.current.enabled).toBe(true));
  jest.mocked(storage.savePushBinding).mockRejectedValueOnce(new Error('storage'));
  await act(() => view.result.current.disable()); expect(api.removePushDevice).toHaveBeenCalled(); expect(view.result.current.enabled).toBe(false);
});

test('retomada de remoção pendente reconhece versão já desativada sem reativação automática', async () => {
  jest.mocked(storage.loadPushBinding).mockResolvedValue({ apiBaseUrl: 'http://localhost:5000', userId: 1, installationId: id, deviceId: id, version: 1, expoPushToken: 'old', platform: 'android', enabled: false, pendingRemoval: true });
  jest.mocked(api.getPushPreferences).mockResolvedValue({ enabled: false, devices: [{ ...device, enabled: false, version: 2 }] });
  const view = renderHook(usePushNotifications, { wrapper }); await waitFor(() => expect(storage.clearPushBinding).toHaveBeenCalled());
  await waitFor(() => expect(view.result.current.busy).toBe(false));
  expect(api.registerPushDevice).not.toHaveBeenCalled(); expect(api.removePushDevice).not.toHaveBeenCalled();
});
