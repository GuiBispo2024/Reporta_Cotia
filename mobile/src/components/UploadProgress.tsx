import { ActivityIndicator, Text, View } from 'react-native';
import { theme } from '../theme';
export function UploadProgress({ phase, percent }: { phase: string; percent: number | null }) {
  return <View style={{ gap: 8 }} accessibilityRole="progressbar" accessibilityLabel={phase}
    accessibilityValue={{ min: 0, max: 100, ...(percent === null ? {} : { now: percent }) }}>
    <ActivityIndicator color={theme.colors.primary} />
    <Text style={{ ...theme.typography.body, color: theme.colors.text }} accessibilityLiveRegion="polite">{phase}{percent !== null && percent < 100 ? ` (${percent}%)` : ''}</Text>
    {percent !== null && <View style={{ height: 8, backgroundColor: theme.colors.border, borderRadius: 4 }}><View style={{ height: 8, width: `${percent}%`, backgroundColor: theme.colors.primary, borderRadius: 4 }} /></View>}
  </View>;
}
