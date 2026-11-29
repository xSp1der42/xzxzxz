import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.js';
import { signMediaKey } from '../utils/tokens.js';
import { HttpError } from '../utils/errors.js';

const { storage } = config;

const s3Options = {
  region: storage.s3.region,
  forcePathStyle: storage.s3.forcePathStyle,
  ...(storage.s3.endpoint ? { endpoint: storage.s3.endpoint } : {}),
  ...(storage.s3.accessKeyId && storage.s3.secretAccessKey
    ? { credentials: { accessKeyId: storage.s3.accessKeyId, secretAccessKey: storage.s3.secretAccessKey } }
    : {}),
};

const s3 = storage.driver === 's3' ? new S3Client(s3Options) : null;

const s3Public = storage.driver === 's3' && storage.s3.publicEndpoint !== storage.s3.endpoint
  ? new S3Client({ ...s3Options, endpoint: storage.s3.publicEndpoint })
  : s3;

function assertKey(key) {
  if (typeof key !== 'string' || !/^[0-9a-f-]{36}\.(webp|gif|mp4|webm)$/.test(key)) {
    throw new HttpError(500, 'Некорректный ключ объекта хранилища');
  }
  return key;
}

function localPath(key) {
  assertKey(key);
  return path.join(storage.localDir, path.basename(key));
}

export const storageService = {
  driver: storage.driver,

  async init() {
    if (storage.driver === 'local') {
      await fs.mkdir(storage.localDir, { recursive: true });
      if (!storage.signingSecret) {
        throw new Error('MEDIA_SIGNING_SECRET должен быть задан для STORAGE_DRIVER=local');
      }
    }
  },

  async put(key, buffer, contentType = 'image/webp') {
    assertKey(key);
    if (storage.driver === 's3') {
      await s3.send(new PutObjectCommand({
        Bucket: storage.s3.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
        Metadata: { 'x-momento-upload': 'true' },
      }));
      return;
    }
    await fs.writeFile(localPath(key), buffer);
  },

  async remove(key) {
    assertKey(key);
    if (storage.driver === 's3') {
      await s3.send(new DeleteObjectCommand({ Bucket: storage.s3.bucket, Key: key }));
      return;
    }
    await fs.rm(localPath(key), { force: true });
  },

  async removeMany(keys) {
    const unique = [...new Set(keys.filter(Boolean))];
    await Promise.allSettled(unique.map((key) => this.remove(key)));
  },

  async getReadUrl(key) {
    assertKey(key);
    if (storage.driver === 's3') {
      return getSignedUrl(s3Public, new GetObjectCommand({ Bucket: storage.s3.bucket, Key: key }), {
        expiresIn: storage.signedUrlTtl,
      });
    }
    const expiresAt = Math.floor(Date.now() / 1000) + storage.signedUrlTtl;
    const sig = signMediaKey(key, expiresAt, storage.signingSecret);
    return `/api/media/${key}?exp=${expiresAt}&sig=${sig}`;
  },
};

export async function serveLocalMedia(req, res, next) {
  if (storage.driver !== 'local') return next();
  try {
    const key = req.params.key;
    const { exp, sig } = req.query;
    assertKey(key);
    const expiresAt = Number.parseInt(exp, 10);
    if (!Number.isSafeInteger(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
      throw new HttpError(403, 'Ссылка на изображение истекла');
    }
    const expected = signMediaKey(key, expiresAt, storage.signingSecret);
    const actual = String(sig || '');
    if (expected.length !== actual.length || !safeEqual(expected, actual)) {
      throw new HttpError(403, 'Некорректная подпись изображения');
    }
    res.set('Cache-Control', 'private, max-age=3600');
    return res.sendFile(localPath(key), (error) => {
      if (error && !res.headersSent) next(error);
    });
  } catch (error) {
    return next(error);
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}
