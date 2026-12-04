import { useEffect, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { canDeleteReport, deleteReport, type Report } from '../services/reportService';
import { toApiError } from '../utils/ApiError';
import { bounded } from '../utils/pushAsync';
import { Button } from './Button';
import { theme } from '../theme';
export function DeleteReportButton({ report, onDeleted }: { report: Report; onDeleted: () => void }) {
  const { user, sessionId, client } = useAuth();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const locked = useRef(false), alive = useRef(true), controller = useRef<AbortController | null>(null);
  const accountKey = `${user?.id}:${sessionId ?? ''}`;
  const account = useRef(accountKey); account.current = accountKey;
  useEffect(() => { alive.current = true; setBusy(false); locked.current = false; return () => { alive.current = false; controller.current?.abort(); }; }, [accountKey]);
  if (!canDeleteReport(report, user)) return null;
  async function remove() {
    if (locked.current || !canDeleteReport(report, user)) return;
    locked.current = true; setBusy(true); setError('');
    const owner = accountKey, abort = new AbortController(); controller.current = abort;
    try {
      await bounded('delete-report', () => deleteReport(client, report.id, abort.signal), 15000, abort.signal);
      if (!alive.current || account.current !== owner) return;
      onDeleted();
      Alert.alert('Denúncia excluída', 'A denúncia foi excluída com sucesso.');
    } catch (reason) {
      if (alive.current && account.current === owner) {
        const failure = toApiError(reason);
        setError(reason instanceof Error && reason.message === 'PUSH_TIMEOUT' || failure.code === 'TIMEOUT'
          ? 'A exclusão demorou para responder. Atualize a lista antes de tentar novamente; a operação pode ter sido concluída.'
          : failure.status === 404 ? 'A denúncia não está mais disponível. Atualize a lista.' : failure.message);
      }
    } finally { abort.abort(); locked.current = false; if (alive.current && account.current === owner) setBusy(false); }
  }
  return <View style={{ gap: 8 }}>
    {!!error && <Text accessibilityRole="alert" style={{ ...theme.typography.body, color: theme.colors.danger }}>{error}</Text>}
    <Button title="Excluir denúncia" icon="trash" variant="danger" loading={busy} onPress={() => {
      if (locked.current) return;
      Alert.alert('Excluir denúncia?', 'Esta ação é permanente e remove a denúncia e suas interações.', [
        { text: 'Cancelar', style: 'cancel' }, { text: 'Excluir', style: 'destructive', onPress: () => void remove() },
      ]);
    }} />
  </View>;
}
