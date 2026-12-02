import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import { useAuth } from './AuthContext';
import { getEnvironment } from '../config/environment';
import { getPushPreferences, registerPushDevice, removePushDevice, setPushPreference, pushUuid, type PushPreferences } from '../services/notificationService';
import { clearPushBinding, installationId, loadPushBinding, savePushBinding, type PushBinding } from '../services/pushStorage';
import { toApiError } from '../utils/ApiError';
import { bounded, PushStepError } from '../utils/pushAsync';
type SDK = typeof import('expo-notifications');
type PushContext = { supported: boolean; busy: boolean; enabled: boolean; message: string; preferences: PushPreferences | null; enable: () => Promise<void>; disable: (all?: boolean) => Promise<void>; refresh: () => Promise<void>; pendingEvent: string | null; consumeEvent: (id: string) => void; notice: string; setNotice: (message: string) => void };
const noop = async () => {};
const Context = createContext<PushContext>({ supported: false, busy: false, enabled: false, message: '', preferences: null, enable: noop, disable: noop, refresh: noop, pendingEvent: null, consumeEvent: () => {}, notice: '', setNotice: () => {} });
export const usePushNotifications = () => useContext(Context);
export function parsePushIntent(data: unknown): string | null {
  const value = data as Record<string, unknown> | null;
  return value?.type === 'report_update' && typeof value.eventId === 'string' && pushUuid.test(value.eventId) ? value.eventId : null;
}
export function PushNotificationProvider({ children }: { children: ReactNode }) {
  const { user, sessionId, client, restoring } = useAuth();
  const environment = useMemo(getEnvironment, []);
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  const supported = ['android', 'ios'].includes(Platform.OS) && Constants.executionEnvironment !== 'storeClient' && typeof projectId === 'string' && pushUuid.test(projectId);
  const [busy, setBusy] = useState(false), [enabled, setEnabled] = useState(false);
  const [preferences, setPreferences] = useState<PushPreferences | null>(null);
  const [message, setMessage] = useState(''), [notice, setNotice] = useState('');
  const [pendingEvent, setPendingEvent] = useState<string | null>(null);
  const userRef = useRef(user?.id); userRef.current = user?.id;
  const generation = useRef(0), alive = useRef(true), allowed = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const active = useRef<{ kind: string; promise: Promise<void> } | null>(null);
  const cancellations = useRef(new Set<AbortController>());
  const sdkRef = useRef<SDK | null>(null);
  // Lazy require keeps native registration out of authentication/Expo Go startup.
  const sdk = useCallback(async (): Promise<SDK> => { sdkRef.current ??= require('expo-notifications') as SDK; return sdkRef.current; }, []);
  const perform = useCallback((consent: boolean, disable = false, all = false): Promise<void> => {
    const kind = disable ? `disable-${all}` : consent ? 'enable' : 'refresh';
    if (active.current && (!consent && !disable || active.current.kind === kind)) return active.current.promise;
    if (disable) {
      generation.current++; cancellations.current.forEach(controller => controller.abort());
      queue.current = Promise.resolve(); allowed.current = false; setEnabled(false);
    }
    const cancellation = new AbortController(); cancellations.current.add(cancellation);
    const owner = userRef.current, epoch = generation.current;
    const sessionCurrent = () => alive.current && userRef.current === owner && generation.current === epoch;
    const current = () => sessionCurrent() && !cancellation.signal.aborted;
    const action = async () => {
      if (!owner || !current()) return;
      setBusy(true);
      const deadline = Date.now() + 60000;
      const step = async <T,>(name: string, work: () => Promise<T>, ms = 8000, late?: (value: T) => void): Promise<T> => {
        stage = name.startsWith('storage') ? 'storage' : name.startsWith('api') ? 'api' : name.includes('token') ? 'token' : 'native';
        const started = Date.now();
        console.info(JSON.stringify({ component: 'push-registration', step: name, status: 'started' }));
        try {
          if (started >= deadline) throw new PushStepError(name, 'PUSH_TIMEOUT');
          const value = await bounded(name, work, Math.min(ms, deadline - Date.now()), cancellation.signal, current, late);
          console.info(JSON.stringify({ component: 'push-registration', step: name, status: 'completed', durationMs: Date.now() - started })); return value;
        } catch (error) {
          console.info(JSON.stringify({ component: 'push-registration', step: name, status: error instanceof PushStepError ? error.code : 'FAILED', durationMs: Date.now() - started })); throw error;
        }
      };
      const revoke = (device: { id: string; version: number }) => bounded('cleanup-device', () => removePushDevice(client, device.id, device.version, owner), 15000).then(() => {}, () => {});
      let stage: 'api' | 'native' | 'token' | 'storage' = 'storage';
      try {
        let binding = await step('storage-binding', () => loadPushBinding()); if (!current()) return;
        stage = 'api';
        if (binding?.apiBaseUrl !== environment.apiBaseUrl) binding = null;
        if (binding && (binding.userId !== owner || binding.pendingRemoval)) {
          if (binding.userId !== owner) {
            const previous = binding;
            const device = await step('api-transfer', () => registerPushDevice(client, { installationId: previous.installationId, expoPushToken: previous.expoPushToken, platform: previous.platform, consent: false }, owner, cancellation.signal), 15000, revoke);
            binding = { ...binding, userId: owner, deviceId: device.id, version: device.version, enabled: false, pendingRemoval: true };
            await step('storage-transfer', () => savePushBinding(binding!, current));
          } else if (binding.pendingRemoval) {
            const state = await step('api-reconcile-removal', () => getPushPreferences(client, owner, cancellation.signal), 15000);
            const device = state.devices.find(item => item.id === binding!.deviceId);
            if (!device || !device.enabled) {
              const previous = binding; await step('storage-clear-disabled', () => clearPushBinding(previous, current)); binding = null;
            } else binding = { ...binding, version: device.version };
          }
          if (binding) {
            const previous = binding;
            await step('api-remove-previous', () => removePushDevice(client, previous.deviceId, previous.version, owner, cancellation.signal), 15000); await step('storage-clear-previous', () => clearPushBinding(previous, current)); binding = null;
          }
          if (!current()) return;
        }
        if (disable) {
          allowed.current = false; setEnabled(false);
          if (all) await step('api-disable-all', () => setPushPreference(client, false, owner, cancellation.signal), 15000);
          if (binding) {
            const previous = binding;
            // A storage failure must not prevent attempting server-side withdrawal.
            await step('storage-disable', () => savePushBinding({ ...previous, enabled: false, pendingRemoval: true }, current)).catch(() => {});
            if (!all) await step('api-disable', () => removePushDevice(client, previous.deviceId, previous.version, owner, cancellation.signal), 15000);
            await step('storage-clear', () => clearPushBinding(previous, current));
          }
          if (supported) { const native = await step('native-sdk', sdk); await step('native-dismiss', () => native.dismissAllNotificationsAsync()); native.clearLastNotificationResponse(); }
          const updated = await step('api-preferences', () => getPushPreferences(client, owner, cancellation.signal), 15000);
          if (current()) { setPreferences(updated); setMessage('Notificações desativadas.'); }
          return;
        }
        const prefs = await step('api-preferences', () => getPushPreferences(client, owner, cancellation.signal), 15000); if (!current()) return;
        setPreferences(prefs);
        if (!supported) { setMessage(Constants.executionEnvironment === 'storeClient'
          ? 'Notificações remotas não estão disponíveis no Expo Go. Use o aplicativo instalado do Reporta Cotia.'
          : typeof projectId !== 'string' || !pushUuid.test(projectId)
            ? 'Esta instalação não possui um identificador Expo válido. Atualize o aplicativo após a configuração do projeto.'
            : 'Esta versão do aplicativo não permite ativar notificações. Use a versão instalada do Reporta Cotia com suporte a notificações.'); return; }
        if (!consent && !(binding?.enabled && prefs.enabled)) { allowed.current = false; setEnabled(false); setMessage(''); return; }
        stage = 'native';
        const native = await step('native-sdk', sdk);
        if (Platform.OS === 'android') {
          await step('android-channel', () => native.setNotificationChannelAsync('reports', { name: 'Atualizações de denúncias', importance: native.AndroidImportance.DEFAULT }));
          const channel = await step('android-channel-read', () => native.getNotificationChannelAsync('reports'));
          if (channel?.importance === native.AndroidImportance.NONE) {
            allowed.current = false; setEnabled(false);
            if (binding) {
              const previous = binding;
              await step('storage-channel-blocked', () => savePushBinding({ ...previous, enabled: false, pendingRemoval: true }, current));
              await step('api-channel-blocked', () => removePushDevice(client, previous.deviceId, previous.version, owner, cancellation.signal), 15000); await step('storage-clear', () => clearPushBinding(previous, current));
            }
            setMessage('O canal de atualizações está desativado no Android. Abra as configurações do celular para permitir notificações do Reporta Cotia.'); return;
          }
        }
        let permission = await step('permissions-read', () => native.getPermissionsAsync());
        if (consent && !permission.granted) permission = await step('permissions-request', () => native.requestPermissionsAsync(), 30000);
        if (!current()) return;
        if (!(permission.granted || permission.ios?.status === native.IosAuthorizationStatus.PROVISIONAL)) {
          allowed.current = false; setEnabled(false);
          if (binding) {
            const previous = binding;
            await step('storage-permission-blocked', () => savePushBinding({ ...previous, enabled: false, pendingRemoval: true }, current));
            await step('api-permission-blocked', () => removePushDevice(client, previous.deviceId, previous.version, owner, cancellation.signal), 15000); await step('storage-clear', () => clearPushBinding(previous, current));
          }
          setMessage('Permissão desativada. Você pode alterá-la nas configurações do aparelho.'); return;
        }
        const install = await step('storage-installation', () => installationId());
        stage = 'token';
        const devicePushToken = await step(Platform.OS === 'android' ? 'fcm-native-token' : 'native-token', () => native.getDevicePushTokenAsync(), 20000);
        const token = (await step('expo-token', () => native.getExpoPushTokenAsync({ projectId, devicePushToken }), 20000)).data;
        if (typeof token !== 'string' || !/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(token)) throw new Error('EXPO_TOKEN_INVALID');
        if (!current()) return;
        stage = 'api';
        const device = await step('api-registration', () => registerPushDevice(client, { installationId: install, expoPushToken: token, platform: Platform.OS as 'android' | 'ios', consent }, owner, cancellation.signal), 15000, revoke);
        const next: PushBinding = { apiBaseUrl: environment.apiBaseUrl, userId: owner, deviceId: device.id, version: device.version, installationId: install, expoPushToken: token, platform: device.platform, enabled: device.enabled, pendingRemoval: false };
        if (!current()) { await revoke(device); return; }
        stage = 'storage';
        try { await step('storage-save', () => savePushBinding(next, current)); } catch (error) { await revoke(device); throw error; }
        if (!current()) return;
        stage = 'api';
        const updated = await step('api-confirmation', () => getPushPreferences(client, owner, cancellation.signal), 15000);
        if (current()) {
          const confirmed = device.enabled && updated.enabled && updated.devices.some(item => item.id === device.id && item.version === device.version && item.enabled);
          allowed.current = confirmed; setEnabled(confirmed); setPreferences(updated);
          setMessage(confirmed ? 'Notificações ativadas neste aparelho.' : 'Ative as notificações para esta conta.');
        }
      } catch (reason) {
        if (sessionCurrent()) {
          allowed.current = false; setEnabled(false);
          if (reason instanceof PushStepError) {
            setMessage(reason.code === 'PUSH_CANCELLED' ? 'Operação cancelada. Você pode tentar novamente.'
              : reason.step.includes('storage') ? 'O armazenamento seguro do celular não respondeu. Tente novamente; se persistir, reinicie o aplicativo.'
                : reason.step.includes('token') ? `O registro ${reason.step === 'fcm-native-token' ? 'Firebase do Android' : 'no Expo'} demorou para responder. Verifique a internet e tente novamente.`
                  : reason.step.includes('api') ? 'O serviço de notificações demorou para responder. Verifique a conexão e tente novamente.'
                    : 'O Android não concluiu a configuração das notificações. Confira as permissões e tente novamente.');
          } else if (stage === 'native' || stage === 'token') {
            const detail = reason instanceof Error ? reason.message : '';
            setMessage(/firebase|fcm|google-services|default.*app/i.test(detail)
              ? 'Esta instalação ainda não está preparada para receber notificações. É necessário atualizar o aplicativo após a configuração do serviço de notificações.'
              : stage === 'token' ? 'Não foi possível gerar o registro de notificações deste celular. Confira sua conexão e tente ativar novamente.'
                : 'Não foi possível ativar as notificações neste celular. Confira a permissão nas configurações e tente novamente.');
          } else if (stage === 'storage') setMessage('Não foi possível salvar as preferências neste celular. Tente novamente.');
          else {
            const failure = toApiError(reason);
            setMessage(failure.status === 404 ? 'O serviço de notificações ainda não está disponível. Tente mais tarde.'
              : failure.code === 'UNEXPECTED_ERROR' ? 'Não foi possível atualizar as notificações. Verifique sua conexão e tente novamente.' : failure.message);
          }
        }
      }
      finally { cancellation.abort(); if (sessionCurrent()) setBusy(false); }
    };
    const result = queue.current.then(action, action); queue.current = result.catch(() => {});
    const tracked = result.finally(() => { cancellations.current.delete(cancellation); if (active.current?.promise === tracked) active.current = null; });
    active.current = { kind, promise: tracked }; return tracked;
  }, [client, environment.apiBaseUrl, projectId, supported, sdk]);
  useEffect(() => {
    generation.current++; cancellations.current.forEach(controller => controller.abort()); queue.current = Promise.resolve(); active.current = null;
    allowed.current = false; setEnabled(false); setBusy(false); setPreferences(null); setMessage('');
    if (!user) {
      setPreferences(null);
      if (sdkRef.current) { void sdkRef.current.dismissAllNotificationsAsync().catch(() => {}); sdkRef.current.clearLastNotificationResponse(); }
    } else if (!restoring) void perform(false);
  }, [user?.id, sessionId, restoring, perform]);
  useEffect(() => {
    alive.current = true;
    const listener = AppState.addEventListener('change', state => { if (state === 'active' && userRef.current) void perform(false); });
    return () => { alive.current = false; generation.current++; cancellations.current.forEach(controller => controller.abort()); allowed.current = false; listener.remove(); };
  }, [perform]);
  useEffect(() => {
    if (!supported) return;
    let stopped = false; const subscriptions: { remove: () => void }[] = []; const seen = new Set<string>();
    void sdk().then(native => {
      if (stopped) return;
      native.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: allowed.current && !!userRef.current, shouldShowList: allowed.current && !!userRef.current, shouldPlaySound: false, shouldSetBadge: false }) });
      const receive = (response: ReturnType<SDK['getLastNotificationResponse']>) => {
        if (!response || response.actionIdentifier !== native.DEFAULT_ACTION_IDENTIFIER) return;
        const id = parsePushIntent(response.notification.request.content.data);
        native.clearLastNotificationResponse();
        if (id && !seen.has(id)) { seen.add(id); if (seen.size > 100) seen.delete(seen.values().next().value!); setPendingEvent(id); }
      };
      subscriptions.push(native.addNotificationResponseReceivedListener(receive));
      subscriptions.push(native.addPushTokenListener(() => { void perform(false); }));
      receive(native.getLastNotificationResponse());
    }).catch(() => { if (!stopped) setMessage('Notificações indisponíveis neste build.'); });
    return () => { stopped = true; subscriptions.forEach(s => s.remove()); sdkRef.current?.setNotificationHandler(null); };
  }, [supported, sdk, perform]);
  return <Context.Provider value={{ supported, busy, enabled, preferences, message, enable: () => perform(true), disable: all => perform(false, true, all), refresh: () => perform(false), pendingEvent, consumeEvent: id => setPendingEvent(current => current === id ? null : current), notice, setNotice }}>{children}</Context.Provider>;
}
