import * as Location from 'expo-location';
import { accuracyDescription, getCurrentLocation, getDevicePosition, parseCoordinates } from '../src/services/locationService';
jest.mock('expo-location', () => ({ requestForegroundPermissionsAsync: jest.fn(), hasServicesEnabledAsync: jest.fn(), watchPositionAsync: jest.fn(), reverseGeocodeAsync: jest.fn(), Accuracy: { Highest: 5 } }));
const remove = jest.fn();
const fix = (accuracy: number | null = 8, timestamp = Date.now()) => ({ timestamp, coords: { latitude: -23.6123456, longitude: -46.9876543, accuracy } }) as Location.LocationObject;
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ granted: true } as any);
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(true);
  jest.mocked(Location.watchPositionAsync).mockImplementation(async (_options, receive) => { receive(fix()); return { remove }; });
  jest.mocked(Location.reverseGeocodeAsync).mockResolvedValue([{ street: 'Rua 13', streetNumber: '123', city: 'Cotia', district: 'Centro' }] as any);
});
afterEach(() => jest.useRealTimers());
test('alta precisão atual preserva casas decimais, identifica endereço sem número e remove listener', async () => {
  await expect(getCurrentLocation()).resolves.toMatchObject({ latitude: -23.6123456, longitude: -46.9876543, accuracy: 8, address: 'Rua 13, Cotia', neighborhood: 'Centro' });
  expect(Location.watchPositionAsync).toHaveBeenCalledWith(expect.objectContaining({ accuracy: Location.Accuracy.Highest }), expect.any(Function), expect.any(Function));
  expect(remove).toHaveBeenCalledTimes(1);
});
test.each([75, null])('precisão %s retorna melhor posição no prazo, sem impedir continuar', async accuracy => {
  jest.useFakeTimers();
  jest.mocked(Location.watchPositionAsync).mockImplementation(async (_options, receive) => { receive(fix(accuracy)); return { remove }; });
  const capture = getDevicePosition();
  await jest.advanceTimersByTimeAsync(15000);
  await expect(capture).resolves.toMatchObject({ accuracy });
  expect(remove).toHaveBeenCalledTimes(1);
});
test('observação curta melhora posição fraca e informa permissão aproximada', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ granted: true, android: { accuracy: 'coarse' } } as any);
  jest.mocked(Location.watchPositionAsync).mockImplementation(async (_options, receive) => { receive(fix(100)); receive(fix(10)); return { remove }; });
  await expect(getDevicePosition()).resolves.toMatchObject({ accuracy: 10, approximatePermission: true });
});
test('permissão negada e GPS desativado são acionáveis e não iniciam listener', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({ granted: false } as any);
  await expect(getDevicePosition()).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(false);
  await expect(getDevicePosition()).rejects.toMatchObject({ code: 'LOCATION_DISABLED' });
  expect(Location.watchPositionAsync).not.toHaveBeenCalled();
});
test('ignora posição antiga e encerra com timeout; nova tentativa funciona', async () => {
  jest.useFakeTimers();
  jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_options, receive) => { receive(fix(1, Date.now() - 60000)); return { remove }; });
  const capture = expect(getDevicePosition()).rejects.toMatchObject({ code: 'LOCATION_TIMEOUT' });
  await jest.advanceTimersByTimeAsync(15000); await capture;
  await expect(getDevicePosition()).resolves.toMatchObject({ accuracy: 8 });
  expect(remove).toHaveBeenCalledTimes(2);
});
test('cancelamento remove inscrição mesmo quando a criação nativa termina depois', async () => {
  let ready!: (subscription: Location.LocationSubscription) => void;
  jest.mocked(Location.watchPositionAsync).mockImplementation(() => new Promise(resolve => { ready = resolve; }));
  const controller = new AbortController();
  const capture = expect(getDevicePosition(controller.signal)).rejects.toMatchObject({ code: 'LOCATION_CANCELED' });
  await new Promise(resolve => setTimeout(resolve, 0));
  controller.abort(); await capture;
  ready({ remove }); await new Promise(resolve => setTimeout(resolve, 0));
  expect(remove).toHaveBeenCalledTimes(1);
});
test('operação já cancelada não abre permissão e geocodificação lenta não bloqueia coordenadas', async () => {
  const controller = new AbortController(); controller.abort();
  await expect(getDevicePosition(controller.signal)).rejects.toMatchObject({ code: 'LOCATION_CANCELED' });
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  jest.useFakeTimers();
  jest.mocked(Location.reverseGeocodeAsync).mockReturnValue(new Promise(() => {}));
  const capture = getCurrentLocation();
  await jest.advanceTimersByTimeAsync(5000);
  await expect(capture).resolves.toMatchObject({ address: '', latitude: -23.6123456 });
});
test('falha nativa tem erro claro e geocodificação indisponível não perde GPS', async () => {
  jest.mocked(Location.watchPositionAsync).mockRejectedValueOnce(new Error('GPS'));
  await expect(getDevicePosition()).rejects.toMatchObject({ code: 'LOCATION_FAILED' });
  jest.mocked(Location.reverseGeocodeAsync).mockRejectedValue(new Error('offline'));
  await expect(getCurrentLocation()).resolves.toMatchObject({ latitude: -23.6123456, address: '' });
});
test('classificação de precisão e coordenadas opcionais aceitam zero, vírgula e exigem par', () => {
  for (const [value, label] of [[5, 'excelente'], [15, 'boa'], [30, 'aceitável'], [50, 'baixa'], [51, 'muito baixa'], [null, 'desconhecida']] as const) expect(accuracyDescription(value)).toContain(label);
  expect(parseCoordinates('', '')).toEqual({});
  expect(parseCoordinates('0', '-46,9')).toEqual({ latitude: 0, longitude: -46.9 });
  for (const pair of [['-23', ''], ['91', '0'], ['0', '181'], ['abc', '0']]) expect(() => parseCoordinates(pair[0]!, pair[1]!)).toThrow();
});
