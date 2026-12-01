import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import { useAuth } from './AuthContext';
import { getEnvironment } from '../config/environment';
import { getPushPreferences, registerPushDevice, removePushDevice, setPushPreference, pushUuid, type PushPreferences } from '../services/notificationService';
import { clearPushBinding, installationId, loadPushBinding, savePushBinding, type PushBinding } from '../services/pushStorage';
import { toApiError } from '../utils/ApiError';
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
  const sdkRef = useRef<SDK | null>(null);
  // Lazy require keeps native registration out of authentication/Expo Go startup.
  const sdk = useCallback(async (): Promise<SDK> => { sdkRef.current ??= require('expo-notifications') as SDK; return sdkRef.current; }, []);
  const perform = useCallback((consent: boolean, disable = false, all = false): Promise<void> => {
    const owner = userRef.current, epoch = generation.current;
    const current = () => alive.current && userRef.current === owner && generation.current === epoch;
    const action = async () => {
      if (!owner || !current()) return;
      setBusy(true);
      let stage: 'api' | 'native' | 'token' | 'storage' = 'storage';
      try {
        let binding = await loadPushBinding(); if (!current()) return;
        stage = 'api';
        if (binding?.apiBaseUrl !== environment.apiBaseUrl) binding = null;
        if (binding && (binding.userId !== owner || binding.pendingRemoval)) {
          if (binding.userId !== owner) {
            const device = await registerPushDevice(client, { installationId: binding.installationId, expoPushToken: binding.expoPushToken, platform: binding.platform, consent: false }, owner);
            binding = { ...binding, userId: owner, deviceId: device.id, version: device.version, enabled: false, pendingRemoval: true };
            await savePushBinding(binding);
          }
          await removePushDevice(client, binding.deviceId, binding.version, owner); await clearPushBinding(binding); binding = null;
          if (!current()) return;
        }
        if (disable) {
          allowed.current = false; setEnabled(false);
          if (all) await setPushPreference(client, false, owner);
          if (binding) {
            await savePushBinding({ ...binding, enabled: false, pendingRemoval: true });
            await removePushDevice(client, binding.deviceId, binding.version, owner); await clearPushBinding(binding);
          }
          if (supported) { const native = await sdk(); await native.dismissAllNotificationsAsync(); native.clearLastNotificationResponse(); }
          const updated = await getPushPreferences(client, owner);
          if (current()) { setPreferences(updated); setMessage('Notificações desativadas.'); }
          return;
        }
        const prefs = await getPushPreferences(client, owner); if (!current()) return;
        setPreferences(prefs);
        if (!supported) { setMessage(Constants.executionEnvironment === 'storeClient'
          ? 'Notificações remotas não estão disponíveis no Expo Go. Use o aplicativo instalado do Reporta Cotia.'
          : typeof projectId !== 'string' || !pushUuid.test(projectId)
            ? 'Esta instalação não possui um identificador Expo válido. Atualize o aplicativo após a configuração do projeto.'
            : 'Esta versão do aplicativo não permite ativar notificações. Use a versão instalada do Reporta Cotia com suporte a notificações.'); return; }
        if (!consent && !(binding?.enabled && prefs.enabled)) { allowed.current = false; setEnabled(false); setMessage(''); return; }
        stage = 'native';
        const native = await sdk();
        if (Platform.OS === 'android') {
          await native.setNotificationChannelAsync('reports', { name: 'Atualizações de denúncias', importance: native.AndroidImportance.DEFAULT });
          const channel = await native.getNotificationChannelAsync('reports');
          if (channel?.importance === native.AndroidImportance.NONE) {
            allowed.current = false; setEnabled(false);
            if (binding) {
              await savePushBinding({ ...binding, enabled: false, pendingRemoval: true });
              await removePushDevice(client, binding.deviceId, binding.version, owner); await clearPushBinding(binding);
            }
            setMessage('O canal de atualizações está desativado no Android. Abra as configurações do celular para permitir notificações do Reporta Cotia.'); return;
          }
        }
        let permission = await native.getPermissionsAsync();
        if (consent && !permission.granted) permission = await native.requestPermissionsAsync();
        if (!current()) return;
        if (!(permission.granted || permission.ios?.status === native.IosAuthorizationStatus.PROVISIONAL)) {
          allowed.current = false; setEnabled(false);
          if (binding) {
            await savePushBinding({ ...binding, enabled: false, pendingRemoval: true });
            await removePushDevice(client, binding.deviceId, binding.version, owner); await clearPushBinding(binding);
          }
          setMessage('Permissão desativada. Você pode alterá-la nas configurações do aparelho.'); return;
        }
        const install = await installationId();
        stage = 'token';
        const token = (await native.getExpoPushTokenAsync({ projectId })).data;
        if (typeof token !== 'string' || !/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(token)) throw new Error('EXPO_TOKEN_INVALID');
        if (!current()) return;
        stage = 'api';
        const device = await registerPushDevice(client, { installationId: install, expoPushToken: token, platform: Platform.OS as 'android' | 'ios', consent }, owner);
        const next: PushBinding = { apiBaseUrl: environment.apiBaseUrl, userId: owner, deviceId: device.id, version: device.version, installationId: install, expoPushToken: token, platform: device.platform, enabled: device.enabled, pendingRemoval: false };
        if (!current()) { await removePushDevice(client, device.id, device.version, owner).catch(() => {}); return; }
        stage = 'storage';
        try { await savePushBinding(next); } catch (error) { await removePushDevice(client, device.id, device.version, owner).catch(() => {}); throw error; }
        if (!current()) return;
        stage = 'api';
        const updated = await getPushPreferences(client, owner);
        if (current()) {
          const confirmed = device.enabled && updated.enabled && updated.devices.some(item => item.id === device.id && item.version === device.version && item.enabled);
          allowed.current = confirmed; setEnabled(confirmed); setPreferences(updated);
          setMessage(confirmed ? 'Notificações ativadas neste aparelho.' : 'Ative as notificações para esta conta.');
        }
      } catch (reason) {
        if (current()) {
          allowed.current = false; setEnabled(false);
          if (stage === 'native' || stage === 'token') {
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
      finally { if (current()) setBusy(false); }
    };
    const result = queue.current.then(action, action); queue.current = result.catch(() => {}); return result;
  }, [client, environment.apiBaseUrl, projectId, supported, sdk]);
  useEffect(() => {
    generation.current++; allowed.current = false; setEnabled(false); setBusy(false);
    if (!user) {
      setPreferences(null);
      if (sdkRef.current) { void sdkRef.current.dismissAllNotificationsAsync().catch(() => {}); sdkRef.current.clearLastNotificationResponse(); }
    } else if (!restoring) void perform(false);
  }, [user?.id, sessionId, restoring, perform]);
  useEffect(() => {
    alive.current = true;
    const listener = AppState.addEventListener('change', state => { if (state === 'active' && userRef.current) void perform(false); });
    return () => { alive.current = false; generation.current++; allowed.current = false; listener.remove(); };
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
