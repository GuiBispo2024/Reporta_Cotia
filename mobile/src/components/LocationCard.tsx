import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from './Button';
import { externalMap, openExternalMap, type MapLocation } from '../services/externalMaps';
import { publicAddress } from '../utils/publicAddress';
import { theme } from '../theme';
import { toApiError } from '../utils/ApiError';

export function LocationCard({ location }: { location: MapLocation }) {
  const [error, setError] = useState('');
  const target = externalMap(location);
  return <View style={{ gap: theme.spacing.sm }}>
    {!!location.localizacao && <Text selectable style={theme.typography.body}>{publicAddress(location.localizacao)}{location.bairro ? ` · ${location.bairro}` : ''}</Text>}
    {target?.coordinates && <Text selectable style={{ ...theme.typography.caption, color: theme.colors.muted }}>Coordenadas: {target.coordinates.latitude}, {target.coordinates.longitude}</Text>}
    {target?.approximate && <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>{location.locationApproximate ? 'Localização aproximada para preservar a privacidade. O mapa externo usa as coordenadas disponibilizadas pela denúncia.' : 'Sem coordenadas válidas. A busca pelo endereço pode mostrar uma localização aproximada.'}</Text>}
    {target ? <Button icon="geo-alt-fill" title="Ver localização no mapa" onPress={() => {
      setError(''); void openExternalMap(location).catch(reason => setError(toApiError(reason).message));
    }} /> : <Text style={{ ...theme.typography.body, color: theme.colors.muted }}>Localização indisponível.</Text>}
    {!!error && <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{error}</Text>}
  </View>;
}
