import { useCallback, useState } from 'react';
import { ActivityIndicator, Text, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Screen } from '../components/Screen';
import { Surface } from '../components/Surface';
import { Button } from '../components/Button';
import { Choices } from '../components/Choices';
import { useAuth } from '../context/AuthContext';
import { categories } from '../services/reportService';
import { getCommunity, type Community, type CommunityFilters } from '../services/communityService';
import { toApiError } from '../utils/ApiError';
import { resolutionLabels } from './ReportsScreen';
import type { RootStackParamList } from '../navigation/types';
import { theme } from '../theme';
import { LocationCard } from '../components/LocationCard';

export function CommunityScreen({ navigation }: { navigation: Pick<NativeStackNavigationProp<RootStackParamList>, 'navigate'> }) {
  const { client } = useAuth();
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = fontScale > 1.3 || width / fontScale < 320;
  const [filters, setFilters] = useState<CommunityFilters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [applied, setApplied] = useState<CommunityFilters>({});
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Community | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [page, setPage] = useState(1);
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setData(null); setPage(1);
    void getCommunity(client, applied, controller.signal).then(
      result => { if (!controller.signal.aborted) setData(result); },
      reason => { if (!controller.signal.aborted) setError(toApiError(reason).message); },
    ).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, applied, attempt]));
  const visible = data?.points ?? [];
  return <Screen>
    <Text accessibilityRole="header" style={theme.typography.heading}>Nossa comunidade</Text>
    <Surface>
      <Button title={showFilters ? 'Ocultar filtros' : 'Filtrar ocorrências'} icon="sliders" onPress={() => setShowFilters(value => !value)} />
      {!showFilters && (applied.categoria || applied.resolucaoStatus) && <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>Filtros: {[applied.categoria, applied.resolucaoStatus && resolutionLabels[applied.resolucaoStatus]].filter(Boolean).join(' · ')}</Text>}
      {showFilters && <>
      <Choices label="Categoria" value={filters.categoria ?? ''} options={[{ value: '', label: 'Todas' }, ...categories.map(value => ({ value, label: value }))]} onChange={categoria => setFilters(current => ({ ...current, categoria: categoria || undefined }))} />
      <Choices label="Situação" value={filters.resolucaoStatus ?? ''} options={[{ value: '', label: 'Todas' }, ...Object.entries(resolutionLabels).map(([value, label]) => ({ value, label }))]} onChange={resolucaoStatus => setFilters(current => ({ ...current, resolucaoStatus: resolucaoStatus || undefined }))} />
      <Button title="Aplicar filtros" icon="sliders" variant="primary" disabled={loading} onPress={() => { setApplied(filters); setShowFilters(false); setAttempt(value => value + 1); }} />
      <Button title="Limpar filtros" onPress={() => { setFilters({}); setApplied({}); setShowFilters(false); setAttempt(value => value + 1); }} />
      </>}
      <Button title="Atualizar comunidade" icon="arrow-clockwise" loading={loading} onPress={() => setAttempt(value => value + 1)} />
    </Surface>
    {loading ? <ActivityIndicator accessibilityLabel="Carregando comunidade" /> : error ? <Surface>
      <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{error}</Text>
      <Button title="Tentar novamente a comunidade" onPress={() => setAttempt(value => value + 1)} />
    </Surface> : data && <>
      <Surface>
        <Text accessibilityRole="header" style={theme.typography.heading}>Nossa comunidade</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {([['Denúncias públicas', data.summary.total], ['Em andamento', data.summary.em_andamento], ['Resolvidas', data.summary.resolvida]] as const).map(([label, count]) => <View key={label} accessible accessibilityLabel={`${label}: ${count}`} style={{ flexBasis: singleColumn ? '100%' : '45%', flexGrow: 1, padding: 12, borderRadius: 10, backgroundColor: theme.colors.tint }}>
            <Text style={theme.typography.heading}>{count.toLocaleString('pt-BR')}</Text><Text style={theme.typography.body}>{label}</Text>
          </View>)}
        </View>
        <Button variant="ghost" title={showSummary ? 'Ocultar resumo por categoria' : 'Ver resumo por categoria'} onPress={() => setShowSummary(value => !value)} />
        {showSummary && <>
        <Text>Totais das denúncias aprovadas para os filtros aplicados, incluindo as sem GPS. Em andamento e resolvidas fazem parte do total.</Text>
        <Text accessibilityRole="header" style={theme.typography.button}>Por categoria</Text>
        {data.categories.map(item => <Text key={item.label}>{item.label}: {item.total.toLocaleString('pt-BR')}</Text>)}
        </>}
        {data.summary.total === 0 && <Text>Nenhuma denúncia pública para estes filtros.</Text>}
      </Surface>
      <Surface>
        <Text accessibilityRole="header" style={theme.typography.heading}>Localizações aproximadas</Text>
        <Text>As localizações públicas são aproximadas para preservar a privacidade. Abra uma ocorrência para consultar seus detalhes.</Text>
        <Text accessibilityLiveRegion="polite">{data.points.length} de {data.total} ocorrências com coordenadas válidas carregadas.</Text>
        {data.truncated && <Text accessibilityRole="alert">Resultados limitados às {data.limit} ocorrências mais recentes com localização. Esta lista não contém todas as denúncias da cidade. Use filtros para reduzir os resultados.</Text>}
        {data.invalidPoints > 0 && <Text>{data.invalidPoints} pontos inválidos foram omitidos.</Text>}
        {data.points.length === 0 && <Text>Nenhuma ocorrência com coordenadas válidas neste recorte.</Text>}
        {visible.slice((page - 1) * 12, page * 12).map(point => <View key={point.id} style={{ gap: 8 }}>
          <Text style={theme.typography.button}>{point.titulo}</Text><Text>{point.categoria} · {resolutionLabels[point.resolucaoStatus]}</Text>
          <LocationCard location={{ latitude: point.latitude, longitude: point.longitude, locationApproximate: true }} />
          <Button title={`Ver ocorrência #${point.id}`} onPress={() => navigation.navigate('ReportDetail', { id: point.id })} />
        </View>)}
        {visible.length > 12 && <><Text>Página {page} de {Math.ceil(visible.length / 12)}</Text>
          <Button title="Ocorrências anteriores" disabled={page <= 1} onPress={() => setPage(value => value - 1)} />
          <Button title="Próximas ocorrências" disabled={page * 12 >= visible.length} onPress={() => setPage(value => value + 1)} /></>}
      </Surface>
    </>}
  </Screen>;
}
