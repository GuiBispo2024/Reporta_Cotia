import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LocationDisclosureForm from '../../src/components/LocationDisclosureForm';
import denunciaService from '../../src/services/denunciaService';
jest.mock('../../src/services/denunciaService', () => ({ __esModule: true, default: { moderar: jest.fn(), buscarPorId: jest.fn() } }));
const report = { id: 9, status: 'aprovada', latitude: '-23.6123456', longitude: '-46.9876543', locationDisclosureStatus: 'protected', locationReviewToken: 'test-fingerprint' };
const onSaved = jest.fn();
beforeEach(() => jest.resetAllMocks());
function chooseVerified() {
  fireEvent.change(screen.getByLabelText('Divulgação da localização'), { target: { value: 'public_verified' } });
  fireEvent.change(screen.getByLabelText('Justificativa da verificação (obrigatória)'), { target: { value: 'Ponto conferido na via pública.' } });
  fireEvent.click(screen.getByRole('checkbox'));
}
test('proteção é padrão inclusive ao revisar denúncia já verificada; controles não aparecem sem permissão', () => {
  const view = render(<LocationDisclosureForm report={{ ...report, locationDisclosureStatus: 'public_verified' }} canReview onSaved={onSaved} />);
  expect(screen.getByLabelText('Divulgação da localização')).toHaveValue('protected');
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  view.rerender(<LocationDisclosureForm report={report} canReview={false} onSaved={onSaved} />);
  expect(screen.queryByLabelText('Divulgação da localização')).not.toBeInTheDocument();
});
test('confirmação e justificativa são exigidas e mapa recebe o par original autorizado', () => {
  render(<LocationDisclosureForm report={report} canReview onSaved={onSaved} />);
  fireEvent.change(screen.getByLabelText('Divulgação da localização'), { target: { value: 'public_verified' } });
  const save = screen.getByRole('button', { name: 'Salvar classificação geográfica' });
  expect(save).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Conferir localização no mapa' }).href).toContain('mlat=-23.6123456');
  fireEvent.change(screen.getByLabelText('Justificativa da verificação (obrigatória)'), { target: { value: 'Ponto conferido na via pública.' } });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(save).not.toBeDisabled();
});
test('decisão isolada não envia status de moderação e não confirma antes da API', async () => {
  let complete;
  denunciaService.moderar.mockReturnValue(new Promise(resolve => { complete = resolve; }));
  render(<LocationDisclosureForm report={report} canReview onSaved={onSaved} />);
  chooseVerified();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar classificação geográfica' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvando classificação…' }));
  expect(denunciaService.moderar).toHaveBeenCalledTimes(1);
  expect(denunciaService.moderar).toHaveBeenCalledWith(9, { locationDisclosure: { status: 'public_verified', justification: 'Ponto conferido na via pública.', confirmed: true, reviewToken: 'test-fingerprint' } });
  expect(onSaved).not.toHaveBeenCalled();
  await act(async () => complete({ denuncia: { ...report, locationDisclosureStatus: 'public_verified' }, message: 'Verificação registrada.' }));
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status')).toHaveTextContent('Verificação registrada.');
});
test('verificação e aprovação usam o mesmo pedido; erros preservam o texto', async () => {
  denunciaService.moderar.mockRejectedValue({ response: { data: { message: 'A localização mudou. Confira novamente.' } } });
  render(<LocationDisclosureForm report={{ ...report, status: 'pendente' }} canReview onSaved={onSaved} />);
  chooseVerified();
  fireEvent.click(screen.getByRole('button', { name: 'Verificar localização e aprovar' }));
  await screen.findByRole('alert');
  expect(denunciaService.moderar).toHaveBeenCalledWith(9, expect.objectContaining({ status: 'aprovada', locationDisclosure: expect.objectContaining({ confirmed: true }) }));
  expect(screen.getByLabelText('Justificativa da verificação (obrigatória)')).toHaveValue('Ponto conferido na via pública.');
  expect(onSaved).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Verificar localização e aprovar' })).not.toBeDisabled());
});
test('coordenadas ausentes impedem verificação, mas permitem preservar proteção', () => {
  render(<LocationDisclosureForm report={{ ...report, latitude: null }} canReview onSaved={onSaved} />);
  chooseVerified();
  expect(screen.getByRole('button', { name: 'Salvar classificação geográfica' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Divulgação da localização'), { target: { value: 'protected' } });
  expect(screen.getByRole('button', { name: 'Salvar classificação geográfica' })).not.toBeDisabled();
});

test('conflito oferece atualização e exige nova confirmação da versão atual', async () => {
  denunciaService.moderar.mockRejectedValue({ response: { data: { code: 'LOCATION_REVIEW_STALE', message: 'Confira novamente.' } } });
  const updated = { ...report, latitude: '-23.7', locationReviewToken: 'new-fingerprint' };
  denunciaService.buscarPorId.mockResolvedValue(updated);
  const view = render(<LocationDisclosureForm report={report} canReview onSaved={onSaved} />);
  chooseVerified();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar classificação geográfica' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Atualizar detalhes para nova conferência' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ denuncia: updated }));
  view.rerender(<LocationDisclosureForm report={updated} canReview onSaved={onSaved} />);
  fireEvent.change(screen.getByLabelText('Divulgação da localização'), { target: { value: 'public_verified' } });
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Salvar classificação geográfica' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Conferir localização no mapa' }).href).toContain('mlat=-23.7');
});
