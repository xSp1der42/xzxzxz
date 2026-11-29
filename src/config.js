import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const int = (value, fallback, min, max) => {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: int(process.env.PORT, 3000, 1, 65535),
  baseUrl: (process.env.APP_BASE_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  databaseUrl: process.env.DATABASE_URL || 'postgres://momento:momento@localhost:5432/momento',
  publicDir: path.resolve(__dirname, '..', 'public'),
  storage: {
    driver: process.env.STORAGE_DRIVER === 'local' ? 'local' : 's3',
    localDir: path.resolve(process.cwd(), process.env.STORAGE_LOCAL_DIR || './storage/media'),
    signingSecret: process.env.MEDIA_SIGNING_SECRET || process.env.SESSION_SECRET || '',
    s3: {
      bucket: process.env.S3_BUCKET || 'momento',
      region: process.env.S3_REGION || 'us-east-1',
      endpoint: process.env.S3_ENDPOINT || undefined,
      // Адрес, который сможет открыть браузер. Может отличаться от внутреннего
      // адреса, если приложение и MinIO запущены в разных контейнерах.
      publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT || undefined,
      forcePathStyle: String(process.env.S3_FORCE_PATH_STYLE ?? 'true') === 'true',
      accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
    },
    signedUrlTtl: int(process.env.SIGNED_URL_TTL, 86400, 300, 604800),
  },
  limits: {
    maxUploadBytes: int(process.env.MAX_UPLOAD_BYTES, 12 * 1024 * 1024, 64 * 1024, 50 * 1024 * 1024),
    maxVideoBytes: int(process.env.MAX_VIDEO_BYTES, 60 * 1024 * 1024, 1024 * 1024, 250 * 1024 * 1024),
    maxFilesPerUpload: int(process.env.MAX_FILES_PER_UPLOAD, 10, 1, 30),
    maxPhotosPerGift: int(process.env.MAX_PHOTOS_PER_GIFT, 200, 1, 1000),
  },
  logLevel: process.env.LOG_LEVEL || 'info',
};
