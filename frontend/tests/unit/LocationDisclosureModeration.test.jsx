import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Moderacao from '../../src/pages/Moderacao';
import HistoricoDenuncia from '../../src/pages/HistoricoDenuncia';
import { AuthContext } from '../../src/context/authContext';
import denunciaService from '../../src/services/denunciaService';
jest.mock('../../src/context/authContext', () => ({ AuthContext: require('react').createContext({ user: null }) }));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn(), useParams: () => ({ id: '9' }) }), { virtual: true });
jest.mock('../../src/services/denunciaService', () => ({ __esModule: true, default: { listarParaModeracao: jest.fn(), moderar: jest.fn(), buscarPorId: jest.fn(), buscarHistorico: jest.fn() } }));
jest.mock('../../src/components/Navbar', () => () => null);
jest.mock('../../src/components/Footer', () => () => null);
jest.mock('../../src/components/ResolutionTimeline', () => () => null);
jest.mock('../../src/components/ImageCarousel', () => () => null);
const report = { id: 9, status: 'aprovada', titulo: 'Buraco', descricao: 'Na pista', localizacao: 'Rua pública', categoria: 'Outros', resolucaoStatus: 'aberta', latitude: -23.6123456, longitude: -46.9876543, locationDisclosureStatus: 'protected', locationReviewToken: 'snapshot-token' };
const permissions = ['moderation.view', 'moderation.review', 'denuncia.audit.view'];
beforeEach(() => {
  jest.clearAllMocks();
  denunciaService.listarParaModeracao.mockImplementation(async query => ({ data: query.status === 'aprovada' ? [report] : [], page: 1, totalPages: 1 }));
});
test('painel existente integra verificação de aprovada e atualiza apenas após sucesso', async () => {
  denunciaService.moderar.mockResolvedValue({ denuncia: { ...report, locationDisclosureStatus: 'public_verified' }, message: 'Classificação registrada.' });
  render(<AuthContext.Provider value={{ user: { permissions } }}><Moderacao /></AuthContext.Provider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Ver detalhes e atualizar' }));
  fireEvent.change(screen.getByLabelText('Divulgação da localização'), { target: { value: 'public_verified' } });
  fireEvent.change(screen.getByLabelText('Justificativa da verificação (obrigatória)'), { target: { value: 'Evidência objetiva do local público.' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar classificação geográfica' }));
  await screen.findByText(/Atual: Local público verificado/);
  expect(denunciaService.moderar).toHaveBeenCalledWith(9, { locationDisclosure: expect.objectContaining({ reviewToken: 'snapshot-token', confirmed: true }) });
});
test('leitura da moderação não oferece controles para divulgar localização', async () => {
  render(<AuthContext.Provider value={{ user: { permissions: ['moderation.view'] } }}><Moderacao /></AuthContext.Provider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Ver detalhes e atualizar' }));
  expect(screen.queryByLabelText('Divulgação da localização')).not.toBeInTheDocument();
});
test('histórico administrativo identifica decisões e coordenadas auditadas', async () => {
  denunciaService.buscarPorId.mockResolvedValue(report);
  denunciaService.buscarHistorico.mockResolvedValue([{ id: 1, tipo: 'moderacao', statusAnterior: 'protected', statusNovo: 'public_verified', motivo: 'Evidência de verificação', createdAt: '2026-11-29T12:00:00Z', User: { username: 'Moderador' }, geography: { event: 'location_disclosure_verified', snapshot: { coordinates: { latitude: '-23.6123456', longitude: '-46.9876543' } } } }]);
  render(<AuthContext.Provider value={{ user: { permissions } }}><HistoricoDenuncia /></AuthContext.Provider>);
  await waitFor(() => expect(screen.getByText('Local público verificado')).toBeInTheDocument());
  expect(screen.getByText('Localização pública')).toBeInTheDocument();
  expect(screen.getByText(/Coordenadas verificadas: -23.6123456, -46.9876543/)).toBeInTheDocument();
});
