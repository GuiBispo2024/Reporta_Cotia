import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Report } from '../services/reportService';
import { resolveImageUrl } from '../utils/imageUrl';
import { theme } from '../theme';
import { Icon } from './Icon';
import { ReportStatus } from './ReportStatus';
import { publicAddress } from '../utils/publicAddress';
import { ManagedImage } from './ManagedImage';

export function ReportCard({ report, apiBaseUrl, onPress }: { report: Report; apiBaseUrl: string; onPress: () => void }) {
  const [failed, setFailed] = useState(false);
  const source = report.imageUrls?.[0] || report.imageUrl;
  const uri = source ? resolveImageUrl(source, apiBaseUrl, __DEV__) : null;
  return <Pressable accessibilityRole="button" accessibilityLabel={`Ver denúncia: ${report.titulo}`} onPress={onPress} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
    {uri && !failed && <View style={styles.cover} pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <ManagedImage uri={uri} style={{ width: '100%', height: '100%' }} resizeMode="cover" onError={() => setFailed(true)} />
    </View>}
    <View style={styles.body}>
      <View style={styles.top}><Text style={styles.category}>{report.categoria}</Text><ReportStatus status={report.status} resolution={report.resolucaoStatus} /></View>
      <Text accessibilityRole="header" numberOfLines={2} style={styles.title}>{report.titulo}</Text>
      <Text numberOfLines={2} style={styles.description}>{report.descricao}</Text>
      <View style={styles.row}><Icon name="geo-alt-fill" size={17} /><Text numberOfLines={2} style={[styles.description, { flex: 1 }]}>{publicAddress(report.localizacao)}{report.bairro ? ` · ${report.bairro}` : ''}</Text></View>
      <View style={styles.meta}>
        <Text style={styles.metaText}>{report.createdAt && Number.isFinite(Date.parse(report.createdAt)) ? new Date(report.createdAt).toLocaleDateString('pt-BR') : `Protocolo #${report.id}`}</Text>
        <View style={styles.row}><Text style={{ color: theme.colors.primaryDark, fontWeight: '700' }}>Ver detalhes</Text><Icon name="arrow-right" size={16} /></View>
      </View>
    </View>
  </Pressable>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: theme.colors.surface, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.border },
  cover: { width: '100%', aspectRatio: 2.4, overflow: 'hidden', borderTopLeftRadius: 17, borderTopRightRadius: 17, backgroundColor: theme.colors.tint },
  body: { padding: theme.spacing.md, gap: theme.spacing.sm },
  top: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  category: { maxWidth: '100%', flexShrink: 1, fontSize: 12, fontWeight: '700', color: theme.colors.primaryDark },
  title: { ...theme.typography.heading, color: theme.colors.text },
  description: { ...theme.typography.body, color: theme.colors.muted },
  row: { flexDirection: 'row', gap: 7, alignItems: 'center' },
  meta: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingTop: 4 },
  metaText: { ...theme.typography.caption, color: theme.colors.muted },
});
