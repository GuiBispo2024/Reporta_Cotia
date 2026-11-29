import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { LocationCard } from '../src/components/LocationCard';
afterEach(() => jest.restoreAllMocks());
test('endereço legado é fallback explícito e falha na abertura é apresentada', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('failed'));
  render(<LocationCard location={{ localizacao: 'Rua São João, 123', bairro: 'Centro' }} />);
  expect(screen.getByText(/A busca pelo endereço pode mostrar/)).toBeTruthy();
  expect(screen.getByText('Rua São João · Centro')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Ver localização no mapa' }));
  await screen.findByText(/Não foi possível abrir o mapa/);
});
test('sem localização não oferece botão sem finalidade', () => {
  render(<LocationCard location={{}} />);
  expect(screen.getByText('Localização indisponível.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Ver localização no mapa' })).toBeNull();
});
