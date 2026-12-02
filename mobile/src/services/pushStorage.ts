import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import type { AxiosInstance } from 'axios';
import { getEnvironment } from '../config/environment';
import { pushUuid } from './notificationService';
import { bounded, PushStepError } from '../utils/pushAsync';
export type PushBinding = { apiBaseUrl: string; userId: number; deviceId: string; version: number; installationId: string; expoPushToken: string; platform: 'android' | 'ios'; enabled: boolean; pendingRemoval: boolean };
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
    || typeof value.expoPushToken !== 'string' || typeof value.apiBaseUrl !== 'string' || !['android', 'ios'].includes(value.platform) || typeof value.enabled !== 'boolean' || typeof value.pendingRemoval !== 'boolean') return null;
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
  const binding = await serial(async valid => {
    const current = await read(valid);
    if (!current || current.apiBaseUrl !== apiBaseUrl || current.userId !== userId) return null;
    const next = { ...current, enabled: false, pendingRemoval: true };
    await write(() => SecureStore.setItemAsync(key(), JSON.stringify(next)), valid); return next;
  });
  if (!binding || !accessToken) return;
  try {
    await raw.delete(`notifications/devices/${binding.deviceId}`, { headers: { Authorization: `Bearer ${accessToken}`, 'If-Match': String(binding.version) } });
    await clearPushBinding(binding);
  } catch { /* Retried by the push provider after the next authentication. */ }
}
