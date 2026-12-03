import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import type { AxiosInstance } from 'axios';
import { getEnvironment } from '../config/environment';
import { pushUuid } from './notificationService';
import { bounded, PushStepError } from '../utils/pushAsync';
export type PushBinding = { apiBaseUrl: string; userId: number; deviceId: string; version: number; installationId: string; expoPushToken: string; platform: 'android' | 'ios'; enabled: boolean; pendingRemoval: boolean; revocationKey?: string };
type Revocation = { apiBaseUrl: string; userId: number; installationId: string; revocationKey: string; pendingRemoval: boolean; keys?: string[] };
const validKey = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const revocationStorageKey = () => `reporta-push-revocation-${getEnvironment().appEnv}`;
async function readRevocation(valid: () => boolean): Promise<Revocation | null> {
  const raw = await SecureStore.getItemAsync(revocationStorageKey());
  if (!valid()) throw new PushStepError('storage', 'PUSH_CANCELLED');
  try {
    const value = raw ? JSON.parse(raw) as Revocation : null;
    return value && Number.isSafeInteger(value.userId) && pushUuid.test(value.installationId) && validKey(value.revocationKey)
      && typeof value.apiBaseUrl === 'string' && typeof value.pendingRemoval === 'boolean'
      && (value.keys === undefined || (Array.isArray(value.keys) && value.keys.length <= 8 && value.keys.every(validKey))) ? value : null;
  } catch { return null; }
}
export function preparePushAuthorization(userId: number, installationId: string, previousKey?: string, current = () => true) {
  return serial(async valid => {
    const revocationKey = validKey(previousKey) ? previousKey : `${randomUUID()}${randomUUID()}`.replace(/-/g, '');
    const previous = await readRevocation(valid);
    const keys = [...new Set([...(previous?.apiBaseUrl === getEnvironment().apiBaseUrl && previous.userId === userId && previous.installationId === installationId ? previous.keys || [previous.revocationKey] : []), revocationKey])];
    if (keys.length > 8) throw new PushStepError('storage-authorization', 'PUSH_STORAGE_BUSY');
    const value: Revocation = { apiBaseUrl: getEnvironment().apiBaseUrl, userId, installationId, revocationKey, keys, pendingRemoval: false };
    await write(() => SecureStore.setItemAsync(revocationStorageKey(), JSON.stringify(value)), () => valid() && current());
    return revocationKey;
  });
}
export function confirmPushAuthorization(revocationKey: string, current = () => true) {
  return serial(async valid => {
    const value = await readRevocation(valid);
    if (value?.revocationKey === revocationKey) await write(() => SecureStore.setItemAsync(revocationStorageKey(), JSON.stringify({ ...value, keys: [revocationKey] })), () => valid() && current());
  });
}
export async function revokePushAuthorization(raw: AxiosInstance, binding: { installationId: string; revocationKey: string }, version?: number) {
  await raw.post('notifications/revoke', { installationId: binding.installationId, revocationKey: binding.revocationKey,
    ...(version === undefined ? {} : { version }) }, { timeout: 15000 });
}
export async function revokePreparedPush(raw: AxiosInstance, userId: number, apiBaseUrl: string) {
  const prepared = await serial(async valid => {
    const value = await readRevocation(valid);
    if (!value || value.userId !== userId || value.apiBaseUrl !== apiBaseUrl) return null;
    return value;
  });
  if (!prepared) return;
  await serial(async valid => {
    const latest = await readRevocation(valid);
    if (latest?.revocationKey === prepared.revocationKey) await write(() => SecureStore.setItemAsync(revocationStorageKey(), JSON.stringify({ ...prepared, pendingRemoval: true })), valid);
  }).catch(() => {});
  await Promise.all((prepared.keys || [prepared.revocationKey]).map(revocationKey => revokePushAuthorization(raw, { installationId: prepared.installationId, revocationKey })));
}
let queue: Promise<unknown> = Promise.resolve();
let writing = false;
function serial<T>(action: (valid: () => boolean) => Promise<T>): Promise<T> {
  const run = () => { let active = true; return bounded('storage', () => action(() => active), 8000).finally(() => { active = false; }); };
  const result = queue.then(run, run); queue = result.catch(() => {}); return result;
}
async function write(action: () => Promise<void>, valid: () => boolean) {
  if (!valid()) throw new PushStepError('storage', 'PUSH_CANCELLED');
  // Native writes cannot be cancelled. Do not allow a later write to race a timed-out one.
  if (writing) throw new PushStepError('storage', 'PUSH_STORAGE_BUSY');
  writing = true;
  try { await action(); } finally { writing = false; }
}
const key = () => `reporta-push-${getEnvironment().appEnv}`;
async function read(valid: () => boolean): Promise<PushBinding | null> {
  const raw = await SecureStore.getItemAsync(key());
  if (!valid()) throw new PushStepError('storage', 'PUSH_CANCELLED');
  if (!raw) return null;
  let value: PushBinding;
  try { value = JSON.parse(raw) as PushBinding; } catch { return null; }
  if (!value || !Number.isSafeInteger(value.userId) || !pushUuid.test(value.deviceId) || !pushUuid.test(value.installationId) || !Number.isSafeInteger(value.version) || value.version < 1
    || typeof value.expoPushToken !== 'string' || typeof value.apiBaseUrl !== 'string' || !['android', 'ios'].includes(value.platform) || typeof value.enabled !== 'boolean' || typeof value.pendingRemoval !== 'boolean'
    || (value.revocationKey !== undefined && !validKey(value.revocationKey))) return null;
  return value;
}
export function loadPushBinding() { return serial(read); }
export function savePushBinding(value: PushBinding, current = () => true) { return serial(valid => write(() => SecureStore.setItemAsync(key(), JSON.stringify(value)), () => valid() && current())); }
export function clearPushBinding(value: PushBinding, guard = () => true) {
  return serial(async valid => {
    const current = await read(() => valid() && guard());
    if (current?.userId === value.userId && current.deviceId === value.deviceId && current.version === value.version) await write(() => SecureStore.deleteItemAsync(key()), () => valid() && guard());
  });
}
export function installationId() {
  return serial(async valid => {
    if (writing) throw new PushStepError('storage', 'PUSH_STORAGE_BUSY');
    const storageKey = `reporta-installation-${getEnvironment().appEnv}`;
    const stored = await SecureStore.getItemAsync(storageKey);
    if (!valid()) throw new PushStepError('storage', 'PUSH_CANCELLED');
    if (stored && pushUuid.test(stored)) return stored;
    const value = randomUUID(); await write(() => SecureStore.setItemAsync(storageKey, value), valid); return value;
  });
}
// No native Notifications import here: authentication must work in Expo Go and
// without push credentials. The tombstone is retained if the network is offline.
export async function detachPushOnLogout(raw: AxiosInstance, accessToken: string | undefined, userId: number | undefined, apiBaseUrl: string) {
  const { binding, prepared } = await serial(async valid => {
    const stored = await read(valid), candidate = await readRevocation(valid);
    const matches = (value: { apiBaseUrl: string; userId: number } | null) => value?.apiBaseUrl === apiBaseUrl && (userId === undefined || value.userId === userId);
    const binding = matches(stored) ? stored : null, prepared = matches(candidate) ? candidate : null;
    return { binding, prepared };
  });
  // Persistence failure must not prevent an already-known server withdrawal.
  await serial(async valid => {
    const latestBinding = await read(valid), latestPrepared = await readRevocation(valid);
    if (binding && latestBinding?.version === binding.version && latestBinding.userId === binding.userId) await write(() => SecureStore.setItemAsync(key(), JSON.stringify({ ...binding, enabled: false, pendingRemoval: true })), valid);
    if (prepared && latestPrepared?.revocationKey === prepared.revocationKey) await write(() => SecureStore.setItemAsync(revocationStorageKey(), JSON.stringify({ ...prepared, pendingRemoval: true })), valid);
  }).catch(() => {});
  try {
    const capabilities = [prepared, binding?.revocationKey ? binding as PushBinding & { revocationKey: string } : null];
    const withdrawals = new Map<string, { installationId: string; revocationKey: string }>();
    for (const capability of capabilities) if (capability) {
      const keys = 'keys' in capability && capability.keys ? capability.keys as string[] : [capability.revocationKey];
      for (const revocationKey of keys) withdrawals.set(revocationKey, { installationId: capability.installationId, revocationKey });
    }
    await Promise.all([...withdrawals.values()].map(capability => revokePushAuthorization(raw, capability)));
    if (binding && !binding.revocationKey) {
      if (!accessToken) return false;
      await raw.delete(`notifications/devices/${binding.deviceId}`, { headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': String(binding.version) }, timeout: 15000 });
    }
    if (binding) await clearPushBinding(binding);
    if (prepared) await serial(async valid => {
      const latest = await readRevocation(valid);
      if (latest?.revocationKey === prepared.revocationKey) await write(() => SecureStore.deleteItemAsync(revocationStorageKey()), valid);
    });
    return true;
  } catch { return false; /* Keep the tombstone; never claim offline withdrawal succeeded. */ }
}
export async function preparePushAccount(raw: AxiosInstance, token: string, userId: number, apiBaseUrl: string, current = () => true) {
  const check = () => { if (!current()) throw new PushStepError('account-change', 'PUSH_CANCELLED'); };
  check();
  const snapshot = await serial(async valid => ({ binding: await read(valid), prepared: await readRevocation(valid) }));
  check();
  const previous = snapshot.binding;
  if (previous?.apiBaseUrl === apiBaseUrl && previous.userId !== userId && !previous.revocationKey) {
    // Upgrade path for old APK storage: transfer disabled while authenticated as
    // the new account, before exposing that account in the UI.
    await raw.post('notifications/devices', { installationId: previous.installationId, expoPushToken: previous.expoPushToken,
      platform: previous.platform, consent: false }, { headers: { Authorization: `Bearer ${token}`, 'If-Match': String(previous.version) }, timeout: 15000 });
    check(); await clearPushBinding(previous, current);
  }
  for (const candidate of [snapshot.prepared, previous?.revocationKey ? previous : null]) {
    check();
    if (candidate?.apiBaseUrl === apiBaseUrl && (candidate.userId !== userId || candidate.pendingRemoval)) {
      if (!await detachPushOnLogout(raw, undefined, candidate.userId, apiBaseUrl)) throw new Error('Não foi possível desativar as notificações anteriores. Verifique a conexão e tente entrar novamente.');
    }
  }
}
