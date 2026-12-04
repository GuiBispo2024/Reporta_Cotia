import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { NotificationSettings } from '../src/components/NotificationSettings';
import { usePushNotifications } from '../src/context/PushNotificationContext';

jest.mock('../src/context/PushNotificationContext', () => ({ usePushNotifications: jest.fn() }));
const enable = jest.fn(), disable = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(usePushNotifications).mockReturnValue({
    supported: true, busy: false, enabled: false, message: '', preferences: { enabled: true, devices: [{ enabled: true }] },
    enable, disable, refresh: jest.fn(), setNotice: jest.fn(),
  } as unknown as ReturnType<typeof usePushNotifications>);
});
afterEach(() => jest.restoreAllMocks());

test('mostra uma ação principal e recolhe ajuda e ações de outros aparelhos', () => {
  render(<NotificationSettings />);
  expect(screen.getByText('Desativadas neste celular')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Desativar em todos os aparelhos' })).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Ativar notificações' }));
  expect(enable).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByRole('button', { name: 'Preciso de ajuda' }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  fireEvent.press(screen.getByRole('button', { name: 'Desativar em todos os aparelhos' }));
  expect(disable).not.toHaveBeenCalled();
  act(() => alert.mock.calls[0]?.[2]?.find(button => button.style === 'destructive')?.onPress?.());
  expect(disable).toHaveBeenCalledWith(true);
});

test('versão sem suporte explica indisponibilidade e não oferece ativação', () => {
  jest.mocked(usePushNotifications).mockReturnValue({ ...usePushNotifications(), supported: false });
  render(<NotificationSettings />);
  expect(screen.getByText('Indisponíveis nesta versão')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Ativar notificações' })).toBeNull();
});
