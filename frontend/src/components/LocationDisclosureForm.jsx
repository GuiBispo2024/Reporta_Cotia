import { useEffect, useId, useRef, useState } from 'react';
import denunciaService from '../services/denunciaService';
import { friendlyError } from '../utils/errorMessage';

export default function LocationDisclosureForm({ report, canReview, onSaved }) {
  const id = useId();
  const working = useRef(false);
  const [status, setStatus] = useState('protected');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [stale, setStale] = useState(false);
  useEffect(() => { setStatus('protected'); setReason(''); setConfirmed(false); setError(''); setMessage(''); setStale(false); }, [report.id, report.locationReviewToken]);
  if (!canReview) return null;
  const validCoordinates = [report.latitude, report.longitude].every(value => ['number', 'string'].includes(typeof value) && String(value).trim() !== '' && Number.isFinite(Number(value)))
    && Math.abs(Number(report.latitude)) <= 90 && Math.abs(Number(report.longitude)) <= 180;
  const verifying = status === 'public_verified';
  const disabled = busy || (verifying && (!validCoordinates || !report.locationReviewToken || !confirmed || reason.trim().length < 10));
  async function save(approve = false) {
    if (working.current || disabled) return;
    working.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const result = await denunciaService.moderar(report.id, {
        ...(approve ? { status: 'aprovada' } : {}),
        locationDisclosure: { status, justification: reason.trim(), confirmed, ...(verifying ? { reviewToken: report.locationReviewToken } : {}) }
      });
      onSaved(result);
      setConfirmed(false); setReason(''); setStatus('protected');
      setMessage(result.message);
    } catch (failure) { setStale(failure?.response?.data?.code === 'LOCATION_REVIEW_STALE'); setError(friendlyError(failure, 'Não foi possível salvar a classificação. Confira os dados e tente novamente.')); }
    finally { working.current = false; setBusy(false); }
  }
  async function refresh() {
    if (working.current) return;
    working.current = true; setBusy(true);
    try { onSaved({ denuncia: await denunciaService.buscarPorId(report.id) }); setConfirmed(false); setStale(false); setError(''); }
    catch (failure) { setError(friendlyError(failure, 'Não foi possível atualizar os detalhes.')); }
    finally { working.current = false; setBusy(false); }
  }
  return <form className="border rounded p-3 mt-3" aria-labelledby={`${id}-title`} onSubmit={event => { event.preventDefault(); void save(); }}>
    <h3 id={`${id}-title`} className="h6 fw-bold">Precisão da localização pública</h3>
    <p className="small text-muted">Atual: {report.locationDisclosureStatus === 'public_verified' ? 'Local público verificado' : 'Localização protegida'}. A resolução numérica não garante precisão física nem anonimato.</p>
    <label htmlFor={`${id}-status`} className="form-label">Divulgação da localização</label>
    <select id={`${id}-status`} className="form-select" value={status} disabled={busy} onChange={event => { setStatus(event.target.value); setConfirmed(false); setError(''); setMessage(''); }}>
      <option value="protected">Localização protegida</option>
      <option value="public_verified">Local público verificado</option>
    </select>
    <p className="small mt-2">{verifying ? 'Permite uma localização pública mais precisa quando o problema está comprovadamente situado em um espaço público e não expõe informações privadas.' : 'Exibe uma localização aproximada para preservar a privacidade do cidadão.'}</p>
    {verifying && <>
      {validCoordinates ? <p className="small">Coordenadas originais: <code>{report.latitude}, {report.longitude}</code><br />
        <a href={`https://www.openstreetmap.org/?mlat=${encodeURIComponent(report.latitude)}&mlon=${encodeURIComponent(report.longitude)}#map=18/${Number(report.latitude)}/${Number(report.longitude)}`} target="_blank" rel="noopener noreferrer">Conferir localização no mapa</a></p> : <p role="alert" className="text-danger small">Esta denúncia não tem coordenadas válidas para verificação.</p>}
      {!report.locationReviewToken && <p role="alert" className="text-danger small">Atualize os detalhes para conferir a versão atual da localização.</p>}
      <p className="small text-muted">Confira se o ponto corresponde ao problema urbano e não ao local de onde o cidadão fez o registro. Se houver dúvida, mantenha a proteção.</p>
    </>}
    <label htmlFor={`${id}-reason`} className="form-label">Justificativa da verificação{verifying ? ' (obrigatória)' : ' (opcional para proteger)'}</label>
    <textarea id={`${id}-reason`} className="form-control" rows="3" maxLength="1000" minLength={verifying ? 10 : undefined} required={verifying} disabled={busy} value={reason} onChange={event => setReason(event.target.value)} />
    {verifying && <div className="form-check mt-3">
      <input id={`${id}-confirmation`} type="checkbox" className="form-check-input" checked={confirmed} required disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
      <label className="form-check-label small" htmlFor={`${id}-confirmation`}>Confirmo que analisei a localização e que sua divulgação com maior precisão não expõe uma residência, propriedade privada ou informações pessoais do cidadão.</label>
    </div>}
    {!!error && <p role="alert" className="text-danger mt-2">{error}</p>}
    {stale && <button type="button" className="btn btn-outline-primary w-100 mt-2" disabled={busy} onClick={() => void refresh()}>Atualizar detalhes para nova conferência</button>}
    {!!message && <p role="status" className="text-success mt-2">{message}</p>}
    <button type="submit" className="btn btn-primary w-100 mt-3" disabled={disabled}>{busy ? 'Salvando classificação…' : 'Salvar classificação geográfica'}</button>
    {verifying && report.status === 'pendente' && <button type="button" className="btn btn-success w-100 mt-2" disabled={disabled} onClick={() => void save(true)}>Verificar localização e aprovar</button>}
  </form>;
}
