import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { theme } from '../theme';
import { useContext, useState } from 'react';
import { Icon, type IconName } from './Icon';
import { SessionActivityContext } from '../context/SessionActivityContext';

export function Field({ label, icon, error, hint, ...props }: TextInputProps & { label: string; icon?: IconName; error?: string; hint?: string }) {
  const markActivity = useContext(SessionActivityContext);
  const [focused, setFocused] = useState(false);
  return <View style={styles.container}>
    <Text style={styles.label}>{label}</Text>
    <View style={[styles.control, props.editable === false && { backgroundColor: theme.colors.disabled }, props.multiline && { alignItems: 'flex-start' }, focused && { borderColor: theme.colors.primary }, !!error && { borderColor: theme.colors.danger }]}>
      {icon && <Icon name={icon} size={19} />}
      <TextInput accessibilityLabel={label} accessibilityHint={error || hint} placeholderTextColor={theme.colors.muted} {...props}
        style={[styles.input, props.multiline && styles.multiline, props.style]} onFocus={(event) => { setFocused(true); props.onFocus?.(event); }} onBlur={(event) => { setFocused(false); props.onBlur?.(event); }}
        onChangeText={(value) => { markActivity(); props.onChangeText?.(value); }} />
    </View>
    {!!error && <Text accessibilityRole="alert" style={{ ...theme.typography.caption, color: theme.colors.danger }}>{error}</Text>}
    {!!hint && !error && <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>{hint}</Text>}
  </View>;
}
const styles = StyleSheet.create({
  container: { gap: 8 }, label: { ...theme.typography.button, color: theme.colors.text },
  control: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, paddingHorizontal: theme.spacing.compact, backgroundColor: theme.colors.surface, borderColor: theme.colors.border, borderWidth: 1, borderRadius: theme.radius.sm },
  input: { ...theme.typography.body, color: theme.colors.text, flex: 1, minWidth: 0, paddingVertical: 12, minHeight: 48 },
  multiline: { minHeight: 120, textAlignVertical: 'top' },
});
