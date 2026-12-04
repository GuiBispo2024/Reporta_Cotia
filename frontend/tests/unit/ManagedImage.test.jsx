import { act, render, screen, waitFor } from '@testing-library/react';
import ManagedImage from '../../src/components/ManagedImage';
import api from '../../src/api/api';
let mockSession = null;
const mockListeners = new Set();
jest.mock('../../src/api/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('../../src/services/sessionManager', () => ({ getSession: () => mockSession, subscribeSession: callback => { mockListeners.add(callback); return () => mockListeners.delete(callback); } }));
const path = '/media/azure/denuncias/12345678-1234-1234-1234-123456789abc.webp';
beforeEach(() => {
  mockSession = null; jest.clearAllMocks();
  URL.createObjectURL = jest.fn(() => 'blob:synthetic'); URL.revokeObjectURL = jest.fn();
  api.get.mockResolvedValue({ data: new Blob(['synthetic']) });
});
test('managed image loads through authenticated API, without placing token in its URL', async () => {
  const view = render(<ManagedImage src={`https://old-api.example${path}`} alt="Foto" />);
  expect(screen.getByRole('img')).not.toHaveAttribute('src', `https://old-api.example${path}`);
  await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:synthetic'));
  expect(api.get).toHaveBeenCalledWith(path, expect.objectContaining({ responseType: 'blob', signal: expect.anything() }));
  view.unmount(); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
});
test('session change discards old image immediately and cancels the prior request', async () => {
  render(<ManagedImage src={path} alt="Foto" />);
  await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:synthetic'));
  api.get.mockReturnValue(new Promise(() => {}));
  act(() => { mockSession = { sessionId: 'other-account' }; mockListeners.forEach(callback => callback()); });
  expect(screen.getByRole('img')).not.toHaveAttribute('src');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
});
test('external images and local preview blobs do not receive authenticated API requests', () => {
  const view = render(<ManagedImage src="https://res.cloudinary.com/example.jpg" alt="Foto" />);
  expect(screen.getByRole('img')).toHaveAttribute('src', 'https://res.cloudinary.com/example.jpg');
  view.rerender(<ManagedImage src="blob:local-preview" alt="Foto" />);
  expect(api.get).not.toHaveBeenCalled();
});
