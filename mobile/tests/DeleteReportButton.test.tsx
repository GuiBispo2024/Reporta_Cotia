import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { DeleteReportButton } from '../src/components/DeleteReportButton';
import { useAuth } from '../src/context/AuthContext';
import { deleteReport, type Report } from '../src/services/reportService';
import { ApiError } from '../src/utils/ApiError';
jest.mock('../src/context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../src/services/reportService', () => ({ ...jest.requireActual('../src/services/reportService'), deleteReport: jest.fn() }));
const report: Report = { id: 9, userId: 1, titulo: 'Teste', descricao: 'Descrição', localizacao: 'Rua', bairro: '', categoria: 'Outros', status: 'rejeitada', resolucaoStatus: 'aberta' };
let alert: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks(); alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(useAuth).mockReturnValue({ user: { id: 1, permissions: ['denuncia.delete_own'] }, client: {} } as any);
  jest.mocked(deleteReport).mockResolvedValue(undefined);
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
function confirm() { alert.mock.calls.find(call => call[0] === 'Excluir denúncia?')![2]!.find((button: { text: string }) => button.text === 'Excluir')!.onPress(); }
test.each(['pendente', 'rejeitada'])('proprietário exclui %s após confirmação; cliques duplicados fazem só uma chamada', async status => {
  const done = jest.fn(); render(<DeleteReportButton report={{ ...report, status }} onDeleted={done} />);
  fireEvent.press(screen.getByRole('button', { name: 'Excluir denúncia' }));
  expect(deleteReport).not.toHaveBeenCalled();
  await act(async () => { confirm(); confirm(); });
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1)); expect(deleteReport).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledWith('Denúncia excluída', expect.any(String));
});
test.each(['approved', 'other-owner', 'no-permission', 'admin-other-owner'])('%s não expõe ação não autorizada', mode => {
  if (mode === 'other-owner' || mode === 'admin-other-owner') jest.mocked(useAuth).mockReturnValue({ user: { id: 2, roles: ['ADMIN'], permissions: ['denuncia.delete_own'] }, client: {} } as any);
  if (mode === 'no-permission') jest.mocked(useAuth).mockReturnValue({ user: { id: 1, permissions: [] }, client: {} } as any);
  render(<DeleteReportButton report={{ ...report, status: mode === 'approved' ? 'aprovada' : 'rejeitada' }} onDeleted={jest.fn()} />);
  expect(screen.queryByRole('button', { name: 'Excluir denúncia' })).toBeNull();
});
test('cancelar diálogo não faz DELETE', () => {
  render(<DeleteReportButton report={report} onDeleted={jest.fn()} />); fireEvent.press(screen.getByRole('button', { name: 'Excluir denúncia' }));
  const cancel = alert.mock.calls[0]![2]!.find((button: { text: string }) => button.text === 'Cancelar')!;
  act(() => cancel.onPress?.()); expect(deleteReport).not.toHaveBeenCalled();
});
test('falha de autorização mantém denúncia e apresenta mensagem', async () => {
  const done = jest.fn(); jest.mocked(deleteReport).mockRejectedValue(new ApiError('Sem permissão para excluir.', 'FORBIDDEN', 403));
  render(<DeleteReportButton report={report} onDeleted={done} />); fireEvent.press(screen.getByRole('button', { name: 'Excluir denúncia' }));
  await act(async () => confirm()); await screen.findByText('Sem permissão para excluir.'); expect(done).not.toHaveBeenCalled();
});
test('timeout encerra loading e não confirma sucesso tardio', async () => {
  jest.useFakeTimers(); const done = jest.fn(); let finish!: () => void;
  jest.mocked(deleteReport).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<DeleteReportButton report={report} onDeleted={done} />); fireEvent.press(screen.getByRole('button', { name: 'Excluir denúncia' })); act(() => confirm());
  await act(async () => { await jest.advanceTimersByTimeAsync(15001); });
  expect(screen.getByRole('button', { name: 'Excluir denúncia' }).props.accessibilityState.busy).toBe(false);
  expect(screen.getByRole('alert').props.children).toContain('Atualize a lista');
  await act(async () => finish()); expect(done).not.toHaveBeenCalled();
});
