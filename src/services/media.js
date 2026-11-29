import sharp from 'sharp';
import { config } from '../config.js';
import { badRequest, tooLarge } from '../utils/errors.js';
import { processImage, MAX_PIXELS } from './images.js';

/**
 * Все поддерживаемые типы пользовательского контента.
 * AI-контент сервис не генерирует: здесь только то, что загрузил человек.
 */
export const ALLOWED_UPLOAD_MIMES = [
  'image/jpeg', 'image/jpg', 'image/pjpeg',
  'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/webm',
];

const GIF_MAGIC = Buffer.from('GIF', 'ascii');
const WEBM_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);

/**
 * Проверяет реальный формат и возвращает данные для сохранения в Object Storage.
 * Статические изображения нормализуются в WebP; GIF остаётся анимированным;
 * видео сохраняется как есть (без перекодирования).
 */
export async function processMedia(buffer, declaredMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw badRequest('Пустой файл');

  const mime = String(declaredMime || '').toLowerCase();
  if (!ALLOWED_UPLOAD_MIMES.includes(mime)) {
    throw badRequest('Поддерживаются JPEG, PNG, WebP, GIF, MP4 и WebM');
  }

  if (mime === 'image/gif') {
    if (buffer.length < 6 || !buffer.subarray(0, 3).equals(GIF_MAGIC)
      || !['87a', '89a'].includes(buffer.toString('ascii', 3, 6))) {
      throw badRequest('Файл не является корректным GIF');
    }
    if (buffer.length > config.limits.maxUploadBytes) throw tooLarge('GIF слишком большой');
    let metadata;
    try {
      metadata = await sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).metadata();
    } catch {
      throw badRequest('Не удалось прочитать GIF');
    }
    if (metadata.format !== 'gif') throw badRequest('Файл не является корректным GIF');
    if (metadata.width * metadata.height > MAX_PIXELS) throw tooLarge('Слишком большое разрешение GIF');
    if ((metadata.pages || 1) > 500) throw tooLarge('Слишком много кадров в GIF');
    return {
      data: buffer,
      mimeType: 'image/gif',
      width: metadata.width,
      height: metadata.height,
      byteSize: buffer.length,
      kind: 'gif',
      extension: 'gif',
    };
  }

  if (mime === 'video/mp4' || mime === 'video/webm') {
    if (buffer.length > config.limits.maxVideoBytes) throw tooLarge('Видео слишком большое');
    const isMp4 = mime === 'video/mp4' && buffer.length > 12 && buffer.toString('ascii', 4, 8) === 'ftyp';
    const isWebm = mime === 'video/webm' && buffer.subarray(0, 4).equals(WEBM_MAGIC);
    if (!isMp4 && !isWebm) throw badRequest('MIME файла не соответствует реальному формату видео');
    return {
      data: buffer,
      mimeType: mime,
      width: 0,
      height: 0,
      byteSize: buffer.length,
      kind: 'video',
      extension: mime === 'video/mp4' ? 'mp4' : 'webm',
    };
  }

  const image = await processImage(buffer, mime);
  return { ...image, kind: 'image', extension: 'webp' };
}
