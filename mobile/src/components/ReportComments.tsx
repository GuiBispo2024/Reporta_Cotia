import { Fragment, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Keyboard, Pressable, Text, TextInput, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { getComments, postComment, deleteComment, updateComment, type ReportComment, type CommentPage } from '../services/commentService';
import { toApiError } from '../utils/ApiError';
import { Button } from './Button';
import { Field } from './Field';
import { theme } from '../theme';
import { Icon } from './Icon';
import { SessionActivityContext } from '../context/SessionActivityContext';
import { resolveImageUrl } from '../utils/imageUrl';

function CommentAvatar({ item, apiBaseUrl }: { item: ReportComment; apiBaseUrl: string }) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const uri = item.avatarUrl ? resolveImageUrl(item.avatarUrl, apiBaseUrl, __DEV__) : null;
  const size = 32;
  return uri && uri !== failedUri
    ? <Image source={{ uri }} accessibilityLabel={`Foto de ${item.username}`} resizeMode="cover"
        onError={() => setFailedUri(uri)} style={{ width: size, height: size, borderRadius: size / 2 }} />
    : <View accessible accessibilityLabel={`Avatar de ${item.username}`} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.colors.tint, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ ...theme.typography.button, color: theme.colors.primaryDark }}>{Array.from(item.username.trim())[0]?.toLocaleUpperCase('pt-BR') || '?'}</Text>
      </View>;
}
function findComment(items: ReportComment[], id: number): ReportComment | undefined {
  for (const item of items) {
    if (item.id === id) return item;
    const child = findComment(item.replies, id);
    if (child) return child;
  }
}
export function ReportComments({ reportId }: { reportId: number }) {
  const { client, user } = useAuth();
  const markActivity = useContext(SessionActivityContext);
  const [result, setResult] = useState<CommentPage | null>(null);
  const [page, setPage] = useState(1), [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [actionError, setActionError] = useState('');
  const [menu, setMenu] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const [inputHeight, setInputHeight] = useState(48);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<ReportComment | null>(null);
  const [editing, setEditing] = useState<ReportComment | null>(null);
  const [editText, setEditText] = useState(''), [message, setMessage] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const pendingEdit = useRef<{ id: number; text: string } | null>(null);
  const working = useRef(false);
  const composerTarget = editing?.id ?? reply?.id;
  function visibleComment(items: ReportComment[], id: number): boolean {
    return items.some(item => item.id === id || (expanded.has(item.id) && visibleComment(item.replies, id)));
  }
  const inlineComposer = !error && composerTarget !== undefined && visibleComment(result?.comments ?? [], composerTarget);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    void getComments(client, reportId, page, controller.signal).then((data) => {
      if (!controller.signal.aborted) {
        if (data.page > data.totalPages && page > 1) setPage(Math.max(1, data.totalPages));
        else {
          setResult(data);
          if (pendingEdit.current) {
            const saved = findComment(data.comments, pendingEdit.current.id);
            if (saved) {
              if (saved.comentario === pendingEdit.current.text.trim()) {
                setEditing(null); setEditText(''); setMessage('Edição confirmada na lista.');
              } else {
                setEditing(saved); setMessage('Lista atualizada. Confira o comentário publicado antes de salvar novamente. O texto da edição foi preservado.');
              }
              pendingEdit.current = null; setUncertain(false); setActionError('');
            } else setActionError('O comentário não está nesta página ou foi removido. Seu texto foi preservado; cancele a edição para navegar pela conversa.');
          }
        }
      }
    }).catch((reason) => { if (!controller.signal.aborted) setError(toApiError(reason).message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [client, reportId, page, attempt]);
  async function send() {
    if (working.current || !user || editing || !text.trim()) return;
    working.current = true; setBusy(true); setActionError('');
    Keyboard.dismiss(); setMessage('');
    try {
      await postComment(client, reportId, text, reply?.id);
      if (reply) setExpanded(current => new Set(current).add(reply.id));
      setText(''); setInputHeight(48); setReply(null); setPage(1); setAttempt((value) => value + 1);
    }
    catch (reason) { const failure = toApiError(reason); setActionError(`${failure.message}${!failure.status || failure.status >= 500 ? ' Atualize a lista antes de reenviar para conferir se o comentário foi publicado.' : ''}`); }
    finally { working.current = false; setBusy(false); }
  }
  async function remove(id: number) {
    if (working.current || editing || !user) return;
    working.current = true; setBusy(true); setActionError('');
    try { await deleteComment(client, id); if (reply?.id === id) setReply(null); setAttempt((value) => value + 1); }
    catch (reason) { setActionError(toApiError(reason).message); }
    finally { working.current = false; setBusy(false); }
  }
  function startEdit(item: ReportComment) {
    if (working.current || loading || editing || user?.id !== item.userId) return;
    setReply(null); setMenu(null); setEditing(item); setEditText(item.comentario); setActionError(''); setMessage('');
  }
  function cancelEdit() {
    const cancel = () => { setEditing(null); setEditText(''); setUncertain(false); pendingEdit.current = null; setActionError(''); setMessage(''); };
    if (busy) return;
    if (uncertain || editText !== editing?.comentario) Alert.alert('Descartar edição?', 'O texto editado será descartado neste aparelho. Uma alteração já recebida pelo servidor continuará publicada.', [
      { text: 'Continuar editando', style: 'cancel' }, { text: 'Descartar edição', style: 'destructive', onPress: cancel },
    ]);
    else cancel();
  }
  async function saveEdit() {
    if (working.current || !editing || user?.id !== editing.userId || uncertain || loading) return;
    working.current = true; setBusy(true); setActionError(''); setMessage(''); Keyboard.dismiss();
    try {
      await updateComment(client, editing.id, editText);
      setEditing(null); setEditText(''); setMessage('Comentário atualizado.'); setAttempt((value) => value + 1);
    } catch (reason) {
      const failure = toApiError(reason);
      if (failure.code !== 'VALIDATION_ERROR' && (!failure.status || failure.status >= 500)) {
        pendingEdit.current = { id: editing.id, text: editText }; setUncertain(true);
        setActionError(`${failure.message} A edição pode ter sido salva. Confira a edição antes de tentar novamente.`);
      } else setActionError(failure.message);
    } finally { working.current = false; setBusy(false); }
  }
  function composer() { return <View style={{ gap: 8, paddingVertical: 8 }}>{user && editing ? <>
      <Text accessibilityRole="header" style={theme.typography.heading}>Editando comentário #{editing.id}</Text>
      <Field label="Editar comentário" value={editText} onChangeText={setEditText} multiline autoFocus maxLength={255} editable={!busy && !uncertain} hint="Até 255 caracteres. A moderação de palavras continua ativa." />
      <Text>{editText.length}/255 caracteres</Text>
      <Button title="Salvar alteração" variant="primary" icon="check-circle-fill" loading={busy} disabled={uncertain || loading || !editText.trim() || editText.trim() === editing.comentario} onPress={() => void saveEdit()} />
      <Button title="Cancelar edição" disabled={busy} onPress={cancelEdit} />
    </> : user ? <>
      {reply && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ ...theme.typography.caption, color: theme.colors.muted, flex: 1 }}>Respondendo a {reply.username}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancelar resposta" disabled={busy} onPress={() => setReply(null)} style={{ minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: theme.colors.primaryDark }}>Cancelar</Text></Pressable>
      </View>}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <TextInput accessibilityLabel="Seu comentário" accessibilityHint="Até 255 caracteres. Toque em publicar para enviar."
          placeholder={reply ? 'Escreva sua resposta…' : 'Escreva um comentário…'} placeholderTextColor={theme.colors.muted}
          value={text} onChangeText={value => { markActivity(); setText(value); }} multiline autoFocus={!!reply} maxLength={255} editable={!busy}
          onContentSizeChange={event => setInputHeight(Math.min(120, Math.max(48, event.nativeEvent.contentSize.height)))}
          style={{ ...theme.typography.body, flex: 1, minWidth: 0, height: inputHeight, minHeight: 48, maxHeight: 120, textAlignVertical: 'top', color: theme.colors.text, backgroundColor: theme.colors.tint, borderColor: theme.colors.border, borderWidth: 1, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 12 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Publicar comentário" accessibilityState={{ disabled: busy || !text.trim(), busy }}
          disabled={busy || !text.trim()} onPress={() => void send()}
          style={({ pressed }) => ({ minHeight: 48, width: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: text.trim() ? theme.colors.primary : theme.colors.disabled, opacity: pressed ? 0.8 : 1 })}>
          {busy ? <ActivityIndicator color={theme.colors.onPrimary} /> : <Icon name="send" color={text.trim() ? theme.colors.onPrimary : theme.colors.muted} />}
        </Pressable>
      </View>
      {text.length >= 200 && <Text style={{ ...theme.typography.caption, color: theme.colors.muted, textAlign: 'right' }}>{text.length}/255</Text>}
    </> : <Text>Entre na aba Conta para comentar.</Text>}</View>; }
  function comment(item: ReportComment, depth = 0): React.ReactNode {
    return <Fragment key={item.id}><View style={{ gap: 8, padding: 12, marginLeft: Math.min(depth, 2) * 8, borderLeftWidth: depth ? 2 : 0, borderColor: theme.colors.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <CommentAvatar item={item} apiBaseUrl={client.defaults?.baseURL ?? ''} />
        <Text style={{ ...theme.typography.button, color: theme.colors.text, flex: 1, minWidth: 0 }}>{item.username}</Text>
      </View>
      <Text selectable style={{ ...theme.typography.body, color: theme.colors.text }}>{item.comentario}</Text>
      <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>{new Date(item.createdAt).toLocaleString('pt-BR')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
        {!!user && <Pressable accessibilityRole="button" accessibilityLabel={`Responder a ${item.username}`} disabled={busy || !!editing}
          onPress={() => { setReply(item); setMenu(null); }} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={{ color: theme.colors.primaryDark, fontWeight: '700' }}>Responder</Text>
        </Pressable>}
        {user?.id === item.userId && <Pressable accessibilityRole="button" accessibilityLabel={`Opções do comentário #${item.id}`}
          accessibilityState={{ expanded: menu === item.id, disabled: busy || !!editing }} disabled={busy || !!editing} onPress={() => setMenu(menu === item.id ? null : item.id)} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={{ color: theme.colors.muted }}>Mais opções</Text>
        </Pressable>}
      </View>
      {user?.id === item.userId && menu === item.id && <>
      <Button variant="ghost" title={`Editar comentário #${item.id}`} icon="pencil-square" disabled={busy || loading || !!editing} onPress={() => startEdit(item)} />
      <Button title={`Excluir comentário #${item.id}`} icon="trash" variant="danger" disabled={busy || !!editing} onPress={() => Alert.alert('Excluir comentário?', 'Respostas associadas também podem ser removidas.', [
        { text: 'Cancelar', style: 'cancel' }, { text: 'Excluir', style: 'destructive', onPress: () => void remove(item.id) },
      ])} /></>}
      {inlineComposer && composerTarget === item.id && composer()}
    </View>
      {item.replies.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel={`${expanded.has(item.id) ? 'Ocultar respostas' : 'Ver respostas'} de ${item.username}`}
        accessibilityState={{ expanded: expanded.has(item.id) }} onPress={() => setExpanded(current => {
          const next = new Set(current); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next;
        })} style={{ minHeight: 48, marginLeft: 12 + Math.min(depth, 2) * 8, justifyContent: 'center' }}>
        <Text style={{ ...theme.typography.button, color: theme.colors.primaryDark }}>{expanded.has(item.id) ? 'Ocultar respostas' : `Ver respostas (${item.replies.length})`}</Text>
      </Pressable>}
      {expanded.has(item.id) && item.replies.map((child) => comment(child, depth + 1))}
    </Fragment>;
  }
  return <View style={{ gap: 12 }}>
    <Text accessibilityRole="header" style={theme.typography.heading}>Comentários{result ? ` (${result.totalComments})` : ''}</Text>
    {(composerTarget === undefined || !inlineComposer) && composer()}
    {loading && <ActivityIndicator accessibilityLabel="Carregando comentários" />}
    {!!error && <Text accessibilityRole="alert">{error}</Text>}
    {!loading && !error && result?.comments.length === 0 && <Text>Ainda não há comentários.</Text>}
    {!error && result?.comments.map((item) => comment(item))}
    <Button variant="ghost" title={uncertain ? 'Conferir edição' : 'Atualizar comentários'} disabled={loading || busy} onPress={() => setAttempt((value) => value + 1)} />
    {(result?.totalPages ?? 0) > 1 && <>
      <Text>Página de comentários {page} de {result?.totalPages}</Text>
      <Button title="Comentários anteriores" disabled={loading || busy || !!editing || page <= 1} onPress={() => setPage((value) => value - 1)} />
      <Button title="Próximos comentários" disabled={loading || busy || !!editing || page >= (result?.totalPages ?? 0)} onPress={() => setPage((value) => value + 1)} />
    </>}
    {!!actionError && <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>{actionError}</Text>}
    {!!message && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.primary }}>{message}</Text>}
  </View>;
}
