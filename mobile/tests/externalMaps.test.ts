import { Linking } from 'react-native';
import { externalMap, openExternalMap } from '../src/services/externalMaps';
afterEach(() => jest.restoreAllMocks());
test.each([[-23.6123456, -46.9876543], [0, 0], ['-23.6123456', '-46.9876543']])('coordenadas %s, %s têm prioridade sobre endereço', (latitude, longitude) => {
  const target = externalMap({ latitude, longitude, localizacao: 'Outra rua' });
  expect(target?.url).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${Number(latitude)},${Number(longitude)}`)}`);
  expect(target?.approximate).toBe(false);
});
test.each([[91, 0], [0, 181], [null, 4], [4, undefined], ['', ''], [true, false], ['Infinity', '3'], ['0x10', '3']])('par inválido %s, %s usa endereço', (latitude, longitude) => {
  const target = externalMap({ latitude, longitude, localizacao: 'Rua São João & José', bairro: 'Centro' });
  expect(target?.url).toContain(encodeURIComponent('Rua São João & José, Centro'));
  expect(target?.approximate).toBe(true);
});
test('ausência completa não cria URL e aproximação pública permanece explícita', async () => {
  expect(externalMap({})).toBeNull();
  await expect(openExternalMap({})).rejects.toMatchObject({ code: 'LOCATION_UNAVAILABLE' });
  expect(externalMap({ latitude: -23.6, longitude: -46.9, locationApproximate: true })?.approximate).toBe(true);
});
test('HTTPS serve para aplicativo ou navegador e falha de Linking tem mensagem segura', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openExternalMap({ latitude: 0, longitude: 0 });
  expect(open).toHaveBeenCalledWith('https://www.google.com/maps/search/?api=1&query=0%2C0');
  open.mockRejectedValue(new Error('native failure'));
  await expect(openExternalMap({ localizacao: 'Rua A' })).rejects.toMatchObject({ code: 'MAP_OPEN_FAILED' });
});
