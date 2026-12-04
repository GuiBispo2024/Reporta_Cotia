import type { AxiosInstance } from 'axios';
import { ApiError } from '../utils/ApiError';
export const pushUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export type PushDevice = { id: string; platform: 'android' | 'ios'; enabled: boolean; version: number; lastSeenAt: string };
export type PushPreferences = { enabled: boolean; devices: PushDevice[]; version?: number };
export type DeviceRegistration = { installationId: string; expoPushToken: string; platform: 'android' | 'ios'; consent: boolean; revocationKey?: string; expectedVersion?: number; expectedPreferenceVersion?: number };
function parseDevice(data: any): PushDevice {
  if (!data || typeof data.id !== 'string' || !pushUuid.test(data.id) || !['android', 'ios'].includes(data.platform) || typeof data.enabled !== 'boolean'
    || !Number.isSafeInteger(data.version) || data.version < 1 || !Number.isFinite(Date.parse(data.lastSeenAt))) throw new ApiError('Resposta de dispositivo inválida.', 'INVALID_RESPONSE');
  return { id: data.id, platform: data.platform, enabled: data.enabled, version: data.version, lastSeenAt: data.lastSeenAt };
}
const account = (id?: number) => id === undefined ? {} : { 'X-Push-Account': String(id) };
export async function getPushPreferences(client: AxiosInstance, userId?: number, signal?: AbortSignal): Promise<PushPreferences> {
  const { data } = await client.get('notifications/preferences', { headers: account(userId), signal, timeout: 15000 });
  if (!data || typeof data.enabled !== 'boolean' || !Array.isArray(data.devices)) throw new ApiError('Preferências inválidas.', 'INVALID_RESPONSE');
  if (data.version !== undefined && (!Number.isSafeInteger(data.version) || data.version < 0)) throw new ApiError('Preferências inválidas.', 'INVALID_RESPONSE');
  return { enabled: data.enabled, ...(data.version === undefined ? {} : { version: data.version }), devices: data.devices.map(parseDevice) };
}
export async function setPushPreference(client: AxiosInstance, enabled: boolean, userId?: number, signal?: AbortSignal) { await client.patch('notifications/preferences', { enabled }, { headers: account(userId), signal, timeout: 15000 }); }
export async function registerPushDevice(client: AxiosInstance, input: DeviceRegistration, userId?: number, signal?: AbortSignal): Promise<PushDevice> {
  const { expectedVersion, ...body } = input;
  const { data } = await client.post('notifications/devices', body, { headers: { ...account(userId), ...(expectedVersion === undefined ? {} : { 'If-Match': String(expectedVersion) }) }, signal, timeout: 15000 }); return parseDevice(data);
}
export async function getPushInstallation(client: AxiosInstance, installationId: string, userId?: number, signal?: AbortSignal): Promise<PushDevice | null> {
  const { data } = await client.get(`notifications/installations/${installationId}`, { headers: account(userId), signal, timeout: 15000 });
  return data === null ? null : parseDevice(data);
}
export async function removePushDevice(client: AxiosInstance, id: string, version: number, userId?: number, signal?: AbortSignal) {
  await client.delete(`notifications/devices/${id}`, { headers: { 'If-Match': String(version), ...account(userId) }, signal, timeout: 15000 });
}
export async function resolvePushEvent(client: AxiosInstance, eventId: string, signal?: AbortSignal): Promise<number> {
  if (!pushUuid.test(eventId)) throw new ApiError('Notificação inválida.', 'INVALID_NOTIFICATION');
  const { data } = await client.get(`notifications/events/${eventId}`, { signal });
  if (data?.eventId !== eventId || !Number.isSafeInteger(data.denunciaId) || data.denunciaId < 1) throw new ApiError('Notificação inválida.', 'INVALID_RESPONSE');
  return data.denunciaId;
}
