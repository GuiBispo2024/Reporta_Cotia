import { useState } from 'react';
import { Alert, Linking, Text, View } from 'react-native';
import { usePushNotifications } from '../context/PushNotificationContext';
import { Surface } from './Surface';
import { Button } from './Button';
import { theme } from '../theme';
export function NotificationSettings() {
  const push = usePushNotifications();
  const [details, setDetails] = useState(false);
  return <Surface>
    <Text accessibilityRole="header" style={theme.typography.heading}>Notificações</Text>
    <Text style={{ ...theme.typography.body, color: theme.colors.muted }}>Saiba quando uma denúncia sua for aprovada ou tiver novidades no atendimento.</Text>
    <View style={{ padding: 12, borderRadius: theme.radius.sm, backgroundColor: theme.colors.tint, gap: 4 }}>
      <Text style={{ ...theme.typography.button, color: theme.colors.primaryDark }} accessibilityLiveRegion="polite">
        {push.busy ? 'Atualizando…' : !push.supported ? 'Indisponíveis nesta versão' : push.enabled ? 'Ativadas neste celular' : 'Desativadas neste celular'}
      </Text>
      <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>{push.enabled ? 'Você pode desativar quando quiser.' : 'A ativação é opcional. Acompanhe suas denúncias também na aba Minhas.'}</Text>
    </View>
    {!!push.message && <Text style={{ ...theme.typography.body, color: theme.colors.text }} accessibilityLiveRegion="polite">{push.message}</Text>}
    {push.supported && <Button variant={push.enabled ? 'secondary' : 'primary'} title={push.enabled ? 'Desativar neste celular' : 'Ativar notificações'} loading={push.busy}
      onPress={() => void (push.enabled ? push.disable() : push.enable())} />}
    <Button variant="ghost" title={details ? 'Fechar ajuda' : 'Preciso de ajuda'} onPress={() => setDetails(value => !value)} />
    {details && <View style={{ gap: 12 }}>
      <Text style={{ ...theme.typography.body, color: theme.colors.muted }}>Confira se as notificações estão permitidas nas configurações do celular. Os avisos chegam quando houver uma atualização nas suas denúncias.</Text>
      <Button title="Abrir configurações do celular" onPress={() => { void Linking.openSettings().catch(() => push.setNotice('Não foi possível abrir as configurações.')); }} />
      <Button title="Verificar novamente" loading={push.busy} onPress={() => void push.refresh()} />
      {!!push.preferences?.devices.some(device => device.enabled) && <Button title="Desativar em todos os aparelhos" variant="danger" disabled={push.busy}
        onPress={() => Alert.alert('Desativar em todos os aparelhos?', 'Você deixará de receber atualizações desta conta em todos os aparelhos.', [
          { text: 'Cancelar', style: 'cancel' }, { text: 'Desativar', style: 'destructive', onPress: () => void push.disable(true) },
        ])} />}
    </View>}
  </Surface>;
}
