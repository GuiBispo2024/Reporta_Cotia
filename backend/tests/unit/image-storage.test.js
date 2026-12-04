const { Readable } = require('stream');
const mockBlob = { uploadData: jest.fn(), download: jest.fn(), deleteIfExists: jest.fn() };
const mockContainer = { getProperties: jest.fn(), getBlockBlobClient: jest.fn(() => mockBlob) };
jest.mock('@azure/storage-blob', () => ({ BlobServiceClient: jest.fn(() => ({ getContainerClient: () => mockContainer })) }));
jest.mock('@azure/identity', () => ({ DefaultAzureCredential: jest.fn() }));
const fs = require('fs');
const sharp = require('sharp');
const images = require('../../storage/images');
const { storeImage, storeImages, deleteImage } = require('../../utils/upload');
const originalEnv = { ...process.env };
let png;
beforeAll(async () => { png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer(); });
beforeEach(() => {
  jest.spyOn(require('../../storage/references'), 'isReferenced').mockResolvedValue(false);
  process.env.NODE_ENV = 'development'; // SDK classes below are explicitly mocked, never real transports.
  process.env.IMAGE_STORAGE_PROVIDER = 'azure';
  process.env.AZURE_STORAGE_BLOB_ENDPOINT = 'https://testaccount.blob.core.windows.net';
  process.env.AZURE_IMAGE_CONTAINER = 'images';
  delete process.env.PUBLIC_API_URL;
  mockContainer.getProperties.mockResolvedValue({});
  mockBlob.uploadData.mockResolvedValue({});
  mockBlob.deleteIfExists.mockResolvedValue({});
});
afterEach(() => { process.env = { ...originalEnv }; jest.restoreAllMocks(); jest.clearAllMocks(); });

test('Azure writes WebP with stable API reference, private cache and no SAS', async () => {
  const url = await storeImage({ buffer: png, mimetype: 'image/png' });
  expect(url).toMatch(/^\/media\/azure\/denuncias\/[0-9a-f-]+\.webp$/);
  expect(images.reference(url).provider).toBe('azure');
  const [buffer, options] = mockBlob.uploadData.mock.calls[0];
  expect((await sharp(buffer).metadata()).format).toBe('webp');
  expect(options.blobHTTPHeaders).toEqual({ blobContentType: 'image/webp', blobCacheControl: 'private, no-store' });
  await deleteImage(url);
  expect(mockBlob.deleteIfExists).toHaveBeenCalledTimes(1);
});
test('Azure download returns stream and uses the object identifier', async () => {
  const stream = Readable.from(['image']);
  mockBlob.download.mockResolvedValue({ readableStreamBody: stream });
  const ref = images.reference('/media/azure/perfis/12345678-1234-1234-1234-123456789abc.webp');
  expect(await images.read(ref)).toBe(stream);
  expect(mockContainer.getBlockBlobClient).toHaveBeenCalledWith(ref.key);
});
test('four images and avatars use the same Azure adapter', async () => {
  expect(await storeImages(Array(4).fill({ buffer: png }))).toHaveLength(4);
  expect(await storeImage({ buffer: png }, 'perfis')).toMatch(/^\/media\/azure\/perfis\//);
  expect(mockBlob.uploadData).toHaveBeenCalledTimes(5);
});
test('Azure delete failure is reported to the caller', async () => {
  mockBlob.deleteIfExists.mockRejectedValueOnce(new Error('network'));
  await expect(deleteImage('/media/azure/denuncias/12345678-1234-1234-1234-123456789abc.webp')).rejects.toMatchObject({ code: 'IMAGE_STORAGE_UNAVAILABLE' });
});
test('local upload writes validated bytes; deletion removes only a regular file', async () => {
  process.env.IMAGE_STORAGE_PROVIDER = 'local';
  const mkdir = jest.spyOn(fs.promises, 'mkdir').mockResolvedValue();
  const write = jest.spyOn(fs.promises, 'writeFile').mockResolvedValue();
  jest.spyOn(fs.promises, 'lstat').mockResolvedValue({ isFile: () => true, isSymbolicLink: () => false });
  const unlink = jest.spyOn(fs.promises, 'unlink').mockResolvedValue();
  const url = await storeImage({ buffer: png, mimetype: 'image/png' });
  expect(url).toMatch(/^\/uploads\/.*\.webp$/);
  expect(mkdir).toHaveBeenCalled();
  expect(write).toHaveBeenCalledWith(expect.stringContaining('uploads'), expect.any(Buffer), { flag: 'wx' });
  await deleteImage(url);
  expect(unlink).toHaveBeenCalledTimes(1);
  expect(mockBlob.uploadData).not.toHaveBeenCalled();
});
test('local read rejects symlinks', async () => {
  jest.spyOn(fs.promises, 'lstat').mockResolvedValue({ isFile: () => false, isSymbolicLink: () => true });
  await expect(images.read(images.reference('/uploads/legacy.png'))).rejects.toMatchObject({ statusCode: 503 });
});
test.each(['endpoint', 'container'])('missing Azure %s fails without local fallback', async field => {
  delete process.env[field === 'endpoint' ? 'AZURE_STORAGE_BLOB_ENDPOINT' : 'AZURE_IMAGE_CONTAINER'];
  await expect(storeImage({ buffer: png })).rejects.toMatchObject({ code: 'IMAGE_STORAGE_CONFIG' });
});
test('public containers are rejected', async () => {
  mockContainer.getProperties.mockResolvedValue({ blobPublicAccess: 'blob' });
  await expect(storeImage({ buffer: png })).rejects.toMatchObject({ statusCode: 503 });
  expect(mockBlob.uploadData).not.toHaveBeenCalled();
});
test('network errors are sanitized and never fall back to disk', async () => {
  const write = jest.spyOn(fs.promises, 'writeFile');
  mockBlob.uploadData.mockRejectedValueOnce(new Error('secret network detail'));
  await expect(storeImage({ buffer: png })).rejects.toMatchObject({ code: 'IMAGE_STORAGE_UNAVAILABLE', statusCode: 503 });
  expect(write).not.toHaveBeenCalled();
});
test('partial multi-upload cleans completed Azure objects', async () => {
  mockBlob.uploadData.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('network'));
  await expect(storeImages([{ buffer: png }, { buffer: png }])).rejects.toMatchObject({ statusCode: 503 });
  expect(mockBlob.deleteIfExists).toHaveBeenCalledTimes(1);
});
test('production requires explicit provider even with Cloudinary credentials', () => {
  process.env.NODE_ENV = 'production';
  delete process.env.IMAGE_STORAGE_PROVIDER;
  expect(() => images.provider()).toThrow('IMAGE_STORAGE_PROVIDER');
});
test.each(['/uploads/../secret.png', '/uploads/%2e%2e.png', '/uploads/sub/file.png', '/uploads/a.png?sig=x', 'https://evil.example/uploads/a.png', '/media/azure/../a.webp'])('rejects unsafe reference %s', value => {
  expect(images.reference(value)).toBeNull();
});
test('normalizes relative and configured legacy absolute references', () => {
  process.env.LEGACY_IMAGE_ORIGINS = 'http://localhost:8081';
  expect(images.reference('uploads/legacy.png').pathname).toBe('/uploads/legacy.png');
  expect(images.reference('http://localhost:8081/uploads/legacy.png').pathname).toBe('/uploads/legacy.png');
});
test('validates decoded content, MIME, size and image count', async () => {
  for (const file of [{ buffer: Buffer.from('html') }, { buffer: png, mimetype: 'text/html' }, { buffer: Buffer.alloc(5 * 1024 * 1024 + 1) }]) {
    await expect(storeImage(file)).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
  }
  await expect(storeImages(Array(5).fill({ buffer: png }))).rejects.toMatchObject({ code: 'IMAGE_LIMIT' });
});
test('rejects SVG before invoking the native decoder even with spoofed PNG MIME', async () => {
  const metadata = jest.spyOn(sharp.prototype, 'metadata');
  await expect(storeImage({ buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), mimetype: 'image/png' })).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
  expect(metadata).not.toHaveBeenCalled();
});
test('test mode blocks real Azure client creation; production forbids local writes', () => {
  process.env.NODE_ENV = 'test';
  expect(() => images.validateConfiguration()).toThrow('bloqueado');
  process.env.NODE_ENV = 'production'; process.env.IMAGE_STORAGE_PROVIDER = 'local';
  expect(() => images.provider()).toThrow('remoto');
});
test('PUBLIC_API_URL cannot persist credentials in newly generated references', async () => {
  process.env.PUBLIC_API_URL = 'https://user:secret@example.org';
  await expect(storeImage({ buffer: png })).rejects.toMatchObject({ code: 'IMAGE_STORAGE_CONFIG' });
  expect(mockBlob.uploadData).not.toHaveBeenCalled();
});
