const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AppError = require('../utils/AppError');
const root = path.resolve(__dirname, '../uploads');
const unavailable = () => new AppError('Armazenamento de imagens indisponível.', 503, 'IMAGE_STORAGE_UNAVAILABLE');

function publicBaseUrl() {
  if (!process.env.PUBLIC_API_URL) return '';
  try {
    const value = new URL(process.env.PUBLIC_API_URL);
    if (!['http:', 'https:'].includes(value.protocol) || value.username || value.password || value.search || value.hash || value.pathname !== '/') throw Error();
    if (process.env.NODE_ENV === 'production' && value.protocol !== 'https:') throw Error();
    return value.origin;
  } catch { throw new AppError('PUBLIC_API_URL deve ser a origem HTTP(S) da API, sem credenciais ou caminho.', 503, 'IMAGE_STORAGE_CONFIG'); }
}

function provider() {
  const legacy = process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET;
  const value = process.env.IMAGE_STORAGE_PROVIDER || (process.env.NODE_ENV === 'production' ? '' : process.env.NODE_ENV !== 'test' && legacy ? 'cloudinary' : 'local');
  if (!['local', 'azure', 'cloudinary'].includes(value)) throw new AppError('Configure IMAGE_STORAGE_PROVIDER.', 503, 'IMAGE_STORAGE_CONFIG');
  if (value === 'local' && process.env.NODE_ENV === 'production') throw new AppError('Produção requer armazenamento remoto explícito.', 503, 'IMAGE_STORAGE_CONFIG');
  return value;
}

// Normalize only this API's references; never fetch arbitrary URLs or accept SAS.
function reference(value) {
  if (typeof value !== 'string' || /[?#\\%]/.test(value) || value.includes('..')) return null;
  let pathname = value;
  if (/^https?:\/\//.test(value)) {
    try {
      const url = new URL(value);
      const allowed = [process.env.PUBLIC_API_URL, ...(process.env.LEGACY_IMAGE_ORIGINS || '').split(',')].filter(Boolean);
      if (!allowed.some(base => new URL(base).origin === url.origin)) return null;
      pathname = url.pathname;
    } catch { return null; }
  }
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  if (/^\/uploads\/[a-zA-Z0-9_-]+\.(?:webp|png|jpg|jpeg)$/i.test(pathname)) return { provider: 'local', key: pathname.slice(9), pathname };
  if (/^\/media\/azure\/(denuncias|perfis)\/[0-9a-f-]{36}\.webp$/.test(pathname)) return { provider: 'azure', key: pathname.slice(13), pathname };
  return null;
}

function azureConfiguration() {
  const endpoint = process.env.AZURE_STORAGE_BLOB_ENDPOINT;
  const container = process.env.AZURE_IMAGE_CONTAINER;
  if (!endpoint || !/^https:\/\/[a-z0-9]+\.blob\.core\.windows\.net\/?$/.test(endpoint) || !/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(container || '') || container.includes('--')) {
    throw new AppError('Configure endpoint e container Azure privados.', 503, 'IMAGE_STORAGE_CONFIG');
  }
  return { endpoint, container };
}
function azureContainer() {
  const { endpoint, container } = azureConfiguration();
  if (process.env.NODE_ENV === 'test') throw new AppError('Transporte Azure real bloqueado nos testes.', 503, 'IMAGE_STORAGE_TEST_NETWORK_DISABLED');
  const { BlobServiceClient } = require('@azure/storage-blob');
  const { DefaultAzureCredential } = require('@azure/identity');
  return new BlobServiceClient(endpoint, new DefaultAzureCredential(), { retryOptions: { maxTries: 3, tryTimeoutInMs: 15000 } }).getContainerClient(container);
}

async function privateContainer() {
  const container = azureContainer();
  const properties = await container.getProperties();
  if (properties.blobPublicAccess) throw unavailable();
  return container;
}

async function store(buffer, folder, { key: requestedKey } = {}) {
  if (!['denuncias', 'perfis'].includes(folder)) throw new AppError('Destino inválido.', 400, 'INVALID_IMAGE_REFERENCE');
  const selected = provider();
  if (selected === 'cloudinary') return null; // Explicit legacy adapter lives in upload.js.
  const base = publicBaseUrl();
  if (requestedKey && (selected !== 'azure' || !new RegExp(`^${folder}/[0-9a-f-]{36}\\.webp$`).test(requestedKey))) throw new AppError('Destino inválido.', 400, 'INVALID_IMAGE_REFERENCE');
  try {
    if (selected === 'azure') {
      const key = requestedKey || `${folder}/${crypto.randomUUID()}.webp`;
      const container = await privateContainer();
      await container.getBlockBlobClient(key).uploadData(buffer, {
        conditions: { ifNoneMatch: '*' },
        blobHTTPHeaders: { blobContentType: 'image/webp', blobCacheControl: 'private, no-store' }
      });
      return `${base}/media/azure/${key}`;
    }
    await fs.promises.mkdir(root, { recursive: true });
    const filename = `${Date.now()}-${crypto.randomUUID()}.webp`;
    await fs.promises.writeFile(path.join(root, filename), buffer, { flag: 'wx' });
    return `${base}/uploads/${filename}`;
  } catch (error) { if (error instanceof AppError) throw error; throw unavailable(); }
}

async function read(ref) {
  if (!ref || reference(ref.pathname)?.key !== ref.key || reference(ref.pathname)?.provider !== ref.provider) {
    throw new AppError('Referência inválida.', 400, 'INVALID_IMAGE_REFERENCE');
  }
  try {
    if (ref.provider === 'azure') {
      const container = await privateContainer();
      return (await container.getBlockBlobClient(ref.key).download()).readableStreamBody;
    }
    const file = path.join(root, ref.key);
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw unavailable();
    return fs.createReadStream(file);
  } catch (error) {
    if (error.code === 'ENOENT' || error.statusCode === 404) throw new AppError('Imagem não encontrada.', 404, 'NOT_FOUND');
    if (error instanceof AppError) throw error;
    throw unavailable();
  }
}

async function remove(ref) {
  if (!ref || reference(ref.pathname)?.key !== ref.key || reference(ref.pathname)?.provider !== ref.provider) {
    throw new AppError('Referência inválida.', 400, 'INVALID_IMAGE_REFERENCE');
  }
  if (ref.provider === 'local') {
    const target = path.resolve(root, ref.key);
    if (path.dirname(target) !== root) throw unavailable();
    try {
      const stat = await fs.promises.lstat(target);
      if (!stat.isFile() || stat.isSymbolicLink()) throw unavailable();
      await fs.promises.unlink(target);
    } catch (error) { if (error.code !== 'ENOENT') throw unavailable(); }
    return;
  }
  try { await (await privateContainer()).getBlockBlobClient(ref.key).deleteIfExists({ deleteSnapshots: 'include' }); }
  catch (error) { if (error instanceof AppError) throw error; throw unavailable(); }
}

module.exports = { provider, reference, store, read, remove, azureConfiguration, validateConfiguration: azureContainer };
