import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';
import { Icon, type IconName } from './Icon';

type Props = { title: string; onPress: () => void; loading?: boolean; disabled?: boolean; icon?: IconName; variant?: 'primary' | 'secondary' | 'accent' | 'ghost' | 'danger' };

export function Button({ title, onPress, loading = false, disabled = false, icon, variant = 'secondary' }: Props) {
  const filled = variant === 'primary';
  const color = filled ? theme.colors.onPrimary : variant === 'danger' ? theme.colors.danger : theme.colors.primaryDark;
  const backgroundColor = filled ? theme.colors.primary : variant === 'accent' ? theme.colors.accent : variant === 'danger' ? theme.colors.dangerTint : variant === 'ghost' ? 'transparent' : theme.colors.tint;
  const borderColor = variant === 'secondary' ? theme.colors.tintBorder : variant === 'danger' ? theme.colors.dangerBorder : 'transparent';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} hitSlop={4}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      disabled={disabled || loading} onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor, borderColor }, pressed && styles.pressed, disabled && !loading && styles.inactive]}>
      <View style={styles.icon}>
        {icon && <View style={loading && { opacity: 0 }}><Icon name={icon} color={color} size={20} /></View>}
        {loading && <ActivityIndicator color={color} style={StyleSheet.absoluteFill} />}
      </View>
      <Text style={[styles.text, { color }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: theme.dimensions.touchTarget, borderRadius: theme.radius.sm, paddingHorizontal: theme.spacing.md, paddingVertical: theme.spacing.compact,
    borderWidth: 1, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: theme.spacing.sm,
  },
  icon: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.8 },
  inactive: { opacity: 0.65 },
  text: { ...theme.typography.button, color: theme.colors.onPrimary, textAlign: 'center', flexShrink: 1 },
});
