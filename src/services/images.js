import sharp from 'sharp';
import { config } from '../config.js';
import { badRequest, tooLarge } from '../utils/errors.js';

const ALLOWED_FORMATS = new Map([
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
]);
const DECLARED_MIME_TO_FORMAT = new Map([
  ['image/jpeg', 'jpeg'],
  ['image/jpg', 'jpeg'],
  ['image/pjpeg', 'jpeg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

export const ALLOWED_UPLOAD_MIMES = [...DECLARED_MIME_TO_FORMAT.keys()];
export const MAX_PIXELS = 40_000_000;

/**
 * Проверяет реальный формат изображения, нормализует его и Преобразует в WebP.
 * Возвращает буфер, готовый к записи в Object Storage.
 */
export async function processImage(buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw badRequest('Пустой файл');
  if (buffer.length > config.limits.maxUploadBytes) throw tooLarge('Файл слишком большой');

  const declaredFormat = DECLARED_MIME_TO_FORMAT.get(String(declaredMime || '').toLowerCase());
  if (!declaredFormat) throw badRequest('Поддерживаются только JPEG, PNG и WebP');

  let metadata;
  try {
    metadata = await sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).metadata();
  } catch {
    throw badRequest('Файл не является корректным изображением');
  }

  const actualFormat = String(metadata.format || '').toLowerCase();
  if (!ALLOWED_FORMATS.has(actualFormat)) throw badRequest('Неподдерживаемый формат изображения');
  if (actualFormat !== declaredFormat) {
    throw badRequest('Расширение/MIME файла не соответствует его реальному формату');
  }
  if (metadata.width * metadata.height > MAX_PIXELS) throw tooLarge('Слишком большое разрешение изображения');

  try {
    const { data, info } = await sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .rotate()
      .flatten({ background: '#fff9f6' })
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    return {
      data,
      mimeType: 'image/webp',
      width: info.width,
      height: info.height,
      byteSize: data.length,
    };
  } catch {
    throw badRequest('Не удалось обработать изображение');
  }
}
