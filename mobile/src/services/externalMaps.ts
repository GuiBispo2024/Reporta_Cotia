import { Linking } from 'react-native';
import { validCoordinates } from '../utils/coordinates';
import { ApiError } from '../utils/ApiError';

export type MapLocation = { latitude?: unknown; longitude?: unknown; localizacao?: string; bairro?: string; locationApproximate?: boolean };
export function externalMap(location: MapLocation) {
  const coords = validCoordinates(location.latitude, location.longitude);
  const address = [location.localizacao?.trim(), location.bairro?.trim()].filter(Boolean).join(', ');
  const query = coords ? `${coords.latitude},${coords.longitude}` : address;
  if (!query) return null;
  return {
    url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
    approximate: !coords || !!location.locationApproximate,
    coordinates: coords,
  };
}
export async function openExternalMap(location: MapLocation): Promise<void> {
  const target = externalMap(location);
  if (!target) throw new ApiError('Localização indisponível para abrir no mapa.', 'LOCATION_UNAVAILABLE');
  // The official HTTPS URL opens Maps when installed and the browser otherwise.
  try { await Linking.openURL(target.url); }
  catch { throw new ApiError('Não foi possível abrir o mapa. Tente novamente ou copie a localização.', 'MAP_OPEN_FAILED'); }
}
