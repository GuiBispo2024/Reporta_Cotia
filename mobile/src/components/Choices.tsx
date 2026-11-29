import { Pressable, Text, View } from 'react-native';
import { theme } from '../theme';
export function Choices({ label, value, options, onChange, disabled = false }: {
  label: string; value: string; options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void; disabled?: boolean;
}) {
  return <View style={{ gap: 8 }}><Text style={{ ...theme.typography.button, color: theme.colors.text }}>{label}</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{options.map((option) => <Pressable key={option.value}
      accessibilityRole="radio" accessibilityLabel={`${label}: ${option.label}`} accessibilityState={{ selected: value === option.value, disabled }}
      disabled={disabled} onPress={() => onChange(option.value)} style={({ pressed }) => ({ maxWidth: '100%', minHeight: theme.dimensions.touchTarget, justifyContent: 'center', padding: theme.spacing.compact, borderRadius: theme.radius.sm, borderWidth: 1, borderColor: value === option.value ? theme.colors.primary : theme.colors.border, opacity: disabled ? 0.65 : pressed ? 0.8 : 1, backgroundColor: value === option.value ? theme.colors.primary : theme.colors.surface })}>
      <Text style={{ ...theme.typography.caption, flexShrink: 1, color: value === option.value ? theme.colors.onPrimary : theme.colors.text }}>{option.label}</Text>
    </Pressable>)}</View>
  </View>;
}
