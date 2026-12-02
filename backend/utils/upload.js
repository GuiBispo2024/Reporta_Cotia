const multer = require('multer');
const AppError = require('./AppError');
const sharp = require('sharp');
const images = require('../storage/images');

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 4, fields: 30, parts: 34, fieldSize: 16 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new AppError('O arquivo selecionado não é uma imagem válida.', 400, 'INVALID_IMAGE'));
    }
    cb(null, true);
  }
});

async function processImage(file) {
  if (!Buffer.isBuffer(file.buffer) || file.buffer.length > 5 * 1024 * 1024 || (file.mimetype && !['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype))) throw new AppError('Imagem inválida ou maior que 5 MiB.', 400, 'INVALID_IMAGE');
  const bytes = file.buffer;
  const raster = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    || (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    || (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP');
  if (!raster) throw new AppError('Envie uma imagem JPEG, PNG ou WebP válida.', 400, 'INVALID_IMAGE');
  let buffer;
  try {
    const decoder = sharp(file.buffer, { limitInputPixels: 25000000, failOn: 'warning' });
    const metadata = await decoder.metadata();
    if (!['jpeg', 'png', 'webp'].includes(metadata.format)) throw new Error('Unsupported format');
    buffer = await decoder.rotate().webp({ quality: 85 }).toBuffer();
  } catch {
    throw new AppError('Envie uma imagem JPEG, PNG ou WebP válida, com até 25 megapixels.', 400, 'INVALID_IMAGE');
  }

  return buffer;
}

async function storeImage(file, folder = 'denuncias') {
  if (!file) return null;
  const buffer = await processImage(file);
  const hasCloudinary = process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET;

  const selected = images.provider();
  if (selected !== 'cloudinary') return images.store(buffer, folder);
  if (process.env.NODE_ENV === 'test') throw new AppError('Transporte Cloudinary real bloqueado nos testes.', 503, 'IMAGE_STORAGE_TEST_NETWORK_DISABLED');
  if (!hasCloudinary) throw new AppError('Configure Cloudinary explicitamente.', 503, 'IMAGE_STORAGE_CONFIG');
  if (hasCloudinary) {
    const { v2: cloudinary } = require('cloudinary');
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET
    });

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: `reporta-cotia/${folder}`, resource_type: 'image' },
        (error, result) => error ? reject(error) : resolve(result.secure_url)
      );
      stream.end(buffer);
    });
  }
}

async function deleteImage(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return;
  const ref = images.reference(imageUrl);
  if (ref) {
    // Compensation must not delete an object that was committed before a later failure.
    if (await require('../storage/references').isReferenced(ref)) return;
    return images.remove(ref);
  }
  const hasCloudinary = process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET;
  const parsedUrl = new URL(imageUrl, process.env.PUBLIC_API_URL || 'http://localhost');
  if (hasCloudinary && parsedUrl.hostname === 'res.cloudinary.com' && parsedUrl.pathname.startsWith(`/${process.env.CLOUDINARY_CLOUD_NAME}/image/upload/`)) {
    if (process.env.NODE_ENV === 'test') throw new AppError('Transporte Cloudinary real bloqueado nos testes.', 503, 'IMAGE_STORAGE_TEST_NETWORK_DISABLED');
    const match = imageUrl.match(/\/upload\/(?:v\d+\/)?(.+)\.[a-zA-Z0-9]+$/);
    if (!match) return;
    if (!match[1].startsWith('reporta-cotia/')) return;
    const { v2: cloudinary } = require('cloudinary');
    cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
    await cloudinary.uploader.destroy(match[1]);
    return;
  }
}

async function storeImages(files) {
  if (!Array.isArray(files) || files.length > 4) throw new AppError('Envie no máximo 4 imagens.', 400, 'IMAGE_LIMIT');
  const urls = [];
  try {
    for (const file of files) urls.push(await storeImage(file));
    return urls;
  } catch (error) {
    await Promise.all(urls.map(url => deleteImage(url).catch(() => {})));
    throw error;
  }
}

module.exports = { upload, storeImage, storeImages, deleteImage, processImage };
