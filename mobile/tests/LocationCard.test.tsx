import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { LocationCard } from '../src/components/LocationCard';
afterEach(() => jest.restoreAllMocks());
test.each([[-23.61, -46.99, true], [-23.6123, -46.9877, true], [-23.6123456, -46.9876543, false]])('link usa coordenadas autorizadas %s, %s e mantém aviso aproximado=%s', (latitude, longitude, locationApproximate) => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  render(<LocationCard location={{ latitude, longitude, locationApproximate }} />);
  expect(!!screen.queryByText(/Localização aproximada do problema urbano/)).toBe(locationApproximate);
  fireEvent.press(screen.getByRole('button', { name: 'Ver localização no mapa' }));
  expect(open).toHaveBeenCalledWith(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`);
});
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
