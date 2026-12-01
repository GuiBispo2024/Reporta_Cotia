import { act, render, screen, waitFor } from '@testing-library/react-native';
import { ManagedImage } from '../src/components/ManagedImage';
import { useAuth } from '../src/context/AuthContext';
import { managedImagePath } from '../src/utils/imageUrl';
jest.mock('../src/context/AuthContext', () => ({ useAuth: jest.fn() }));
const uri = 'https://api.example.org/media/azure/denuncias/12345678-1234-1234-1234-123456789abc.webp';
test('native image waits for scoped source headers and clears previous account source', async () => {
  const imageSource = jest.fn().mockResolvedValue({ uri, headers: { Authorization: 'Bearer synthetic' }, cache: 'reload' });
  jest.mocked(useAuth).mockReturnValue({ user: { id: 1 }, sessionId: 'one', imageSource } as any);
  const view = render(<ManagedImage uri={uri} accessibilityLabel="Foto" />);
  await waitFor(() => expect(screen.getByLabelText('Foto').props.source.headers.Authorization).toBe('Bearer synthetic'));
  imageSource.mockReturnValue(new Promise(() => {}));
  jest.mocked(useAuth).mockReturnValue({ user: { id: 2 }, sessionId: 'two', imageSource } as any);
  view.rerender(<ManagedImage uri={uri} accessibilityLabel="Foto" />);
  expect(screen.getByLabelText('Foto').props.source).toBeUndefined();
  await act(async () => {});
});
test('managed path parser rejects credentials, SAS, traversal and external formats', () => {
  expect(managedImagePath(uri)).toContain('/media/azure/denuncias/');
  for (const value of [uri + '?sig=secret', 'https://user:secret@example.org/uploads/a.webp', '/uploads/../private.webp', 'javascript:alert(1)', 'https://cdn.example/a.jpg']) expect(managedImagePath(value)).toBeNull();
});
