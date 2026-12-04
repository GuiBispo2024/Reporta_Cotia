import * as Location from 'expo-location';
import { ApiError } from '../utils/ApiError';
import { publicAddress } from '../utils/publicAddress';
import { validCoordinates } from '../utils/coordinates';

async function withTimeout<T>(promise: Promise<T>, milliseconds: number, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const canceled = () => new ApiError('Captura de localização cancelada.', 'LOCATION_CANCELED');
  if (signal?.aborted) throw canceled();
  let abort = () => {};
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ApiError('Não foi possível obter a localização a tempo. Tente novamente ou informe o endereço manualmente.', 'LOCATION_TIMEOUT')), milliseconds);
    }), new Promise<never>((_, reject) => {
      abort = () => reject(canceled()); signal?.addEventListener('abort', abort, { once: true });
    })]);
  } finally { if (timer) clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}
export function parseCoordinates(latitude: string, longitude: string): { latitude?: number; longitude?: number } {
  if (!latitude.trim() && !longitude.trim()) return {};
  const coordinates = validCoordinates(latitude.trim().replace(',', '.'), longitude.trim().replace(',', '.'));
  if (!coordinates) {
    throw new ApiError('Informe latitude entre -90 e 90 e longitude entre -180 e 180, ou remova ambas.', 'INVALID_COORDINATES');
  }
  return coordinates;
}
export type DevicePosition = { latitude: number; longitude: number; accuracy: number | null; approximatePermission?: boolean };
export function accuracyDescription(accuracy: number | null | undefined) {
  if (accuracy == null || !Number.isFinite(accuracy) || accuracy < 0) return 'Precisão desconhecida. Confira o local antes de continuar.';
  const label = accuracy <= 5 ? 'excelente' : accuracy <= 15 ? 'boa' : accuracy <= 30 ? 'aceitável' : accuracy <= 50 ? 'baixa' : 'muito baixa';
  return `Precisão estimada: ${Math.round(accuracy)} metros (${label}).${accuracy > 30 ? ' Você pode tentar novamente ou continuar com esta localização.' : ''}`;
}
export async function getDevicePosition(signal?: AbortSignal): Promise<DevicePosition> {
  if (signal?.aborted) throw new ApiError('Captura de localização cancelada.', 'LOCATION_CANCELED');
  const permission = await withTimeout(Location.requestForegroundPermissionsAsync(), 15000, signal);
  if (!permission.granted) throw new ApiError('Permita a localização nas configurações ou preencha o endereço manualmente.', 'PERMISSION_DENIED');
  if (!await withTimeout(Location.hasServicesEnabledAsync(), 5000, signal)) throw new ApiError('Ative a localização do celular ou preencha o endereço manualmente.', 'LOCATION_DISABLED');
  if (signal?.aborted) throw new ApiError('Captura de localização cancelada.', 'LOCATION_CANCELED');
  // A short foreground watch can improve a weak fix and, unlike getCurrentPositionAsync,
  // can be removed on cancel/timeout. Never use last-known or background positions.
  return new Promise((resolve, reject) => {
    let done = false, best: DevicePosition | null = null, subscription: Location.LocationSubscription | undefined;
    const finish = (error?: ApiError) => {
      if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); subscription?.remove();
      if (error) reject(error); else if (best) resolve(best);
      else reject(new ApiError('Não foi possível obter a localização a tempo. Tente novamente ou informe o endereço manualmente.', 'LOCATION_TIMEOUT'));
    };
    const abort = () => finish(new ApiError('Captura de localização cancelada.', 'LOCATION_CANCELED'));
    const timer = setTimeout(() => finish(), 15000);
    signal?.addEventListener('abort', abort, { once: true });
    void Promise.resolve().then(() => Location.watchPositionAsync({ accuracy: Location.Accuracy.Highest, timeInterval: 1000, distanceInterval: 0 }, position => {
      if (done || !Number.isFinite(position.timestamp) || position.timestamp < Date.now() - 10000) return;
      const coords = validCoordinates(position.coords.latitude, position.coords.longitude);
      if (!coords) return;
      const rawAccuracy = position.coords.accuracy;
      const accuracy = rawAccuracy != null && Number.isFinite(rawAccuracy) && rawAccuracy >= 0 ? rawAccuracy : null;
      const next = { ...coords, accuracy, approximatePermission: permission.android?.accuracy === 'coarse' || permission.ios?.accuracy === 'reduced' };
      if (!best || (accuracy !== null && (best.accuracy === null || accuracy < best.accuracy))) best = next;
      if (accuracy !== null && accuracy <= 30) finish();
    }, () => finish(best ? undefined : new ApiError('Não foi possível capturar a localização. Tente novamente ou informe o endereço manualmente.', 'LOCATION_FAILED'))))
      .then(value => { subscription = value; if (done) value.remove(); })
      .catch(() => finish(best ? undefined : new ApiError('Não foi possível capturar a localização. Tente novamente ou informe o endereço manualmente.', 'LOCATION_FAILED')));
  });
}
export async function getCurrentLocation(signal?: AbortSignal): Promise<DevicePosition & { address: string; neighborhood: string }> {
  const coords = await getDevicePosition(signal);
  let address = ''; let neighborhood = '';
  try {
    const [place] = await withTimeout(Location.reverseGeocodeAsync(coords), 5000, signal);
    if (place) {
      address = [publicAddress(place.street ?? ''), place.city].filter(Boolean).join(', ');
      neighborhood = place.district ?? '';
    }
  } catch { if (signal?.aborted) throw new ApiError('Captura de localização cancelada.', 'LOCATION_CANCELED'); }
  return { ...coords, address, neighborhood };
}
