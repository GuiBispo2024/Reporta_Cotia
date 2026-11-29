import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { theme } from '../theme';
export function Surface({ children }: PropsWithChildren) {
  return <View style={{ padding: theme.spacing.md, gap: theme.spacing.md, borderWidth: 1, borderColor: theme.colors.border, borderRadius: theme.radius.md, backgroundColor: theme.colors.surface, ...theme.shadow }}>{children}</View>;
}
