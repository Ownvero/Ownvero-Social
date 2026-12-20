import fs from 'node:fs';
import path from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getAppOrigin } from './db';
import { randomId } from './crypto';

const ALLOWED_MIME_TYPES: Record<string, { ext: string; kind: 'image' | 'video' }> = {
  'image/jpeg': { ext: '.jpg', kind: 'image' },
  'image/png': { ext: '.png', kind: 'image' },
  'image/webp': { ext: '.webp', kind: 'image' },
  'image/gif': { ext: '.gif', kind: 'image' },
  'video/mp4': { ext: '.mp4', kind: 'video' },
  'video/quicktime': { ext: '.mov', kind: 'video' },
  'video/webm': { ext: '.webm', kind: 'video' },
};

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

export function getLocalMediaDir(): string {
  const dir = path.resolve(process.cwd(), '.data', 'media');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function sanitizeFilename(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100) || 'asset';
}

export async function storeMediaBuffer(input: {
  workspaceId: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{
  id: string;
  kind: 'image' | 'video';
  storageDriver: 'local' | 's3';
  storageKey: string;
  publicUrl: string;
  bytes: number;
  filename: string;
}> {
  const meta = ALLOWED_MIME_TYPES[input.mimeType.toLowerCase()];
  if (!meta) {
    throw new Error(
      `Unsupported media type "${input.mimeType}". Allowed: JPEG, PNG, WebP, GIF, MP4, MOV, WebM.`
    );
  }
  if (input.buffer.byteLength === 0 || input.buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error(`File size must be between 1 byte and ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`);
  }

  const id = randomId('med');
  const safeName = sanitizeFilename(input.filename);
  const storageKey = `${input.workspaceId}/${id}${meta.ext}`;

  const s3Bucket = process.env.S3_BUCKET?.trim();
  const s3AccessKey = process.env.S3_ACCESS_KEY_ID?.trim();
  const s3SecretKey = process.env.S3_SECRET_ACCESS_KEY?.trim();

  if (s3Bucket && s3AccessKey && s3SecretKey) {
    const client = new S3Client({
      region: process.env.S3_REGION || 'auto',
      endpoint: process.env.S3_ENDPOINT || undefined,
      credentials: { accessKeyId: s3AccessKey, secretAccessKey: s3SecretKey },
    });
    await client.send(
      new PutObjectCommand({
        Bucket: s3Bucket,
        Key: storageKey,
        Body: input.buffer,
        ContentType: input.mimeType,
      })
    );
    const base = (process.env.S3_PUBLIC_BASE_URL || `https://${s3Bucket}.s3.amazonaws.com`).replace(/\/+$/, '');
    return {
      id,
      kind: meta.kind,
      storageDriver: 's3',
      storageKey,
      publicUrl: `${base}/${storageKey}`,
      bytes: input.buffer.byteLength,
      filename: safeName,
    };
  }

  const mediaDir = getLocalMediaDir();
  const targetPath = path.join(mediaDir, `${id}${meta.ext}`);
  fs.writeFileSync(targetPath, input.buffer);

  return {
    id,
    kind: meta.kind,
    storageDriver: 'local',
    storageKey: `${id}${meta.ext}`,
    publicUrl: `${getAppOrigin()}/api/v1/media/file/${id}${meta.ext}`,
    bytes: input.buffer.byteLength,
    filename: safeName,
  };
}

export function resolveLocalMediaFile(storageKey: string): { filePath: string; mimeType: string } | null {
  // Prevent directory traversal — only allow basename matching our generated IDs
  if (!/^[a-zA-Z0-9_-]+\.(jpg|png|webp|gif|mp4|mov|webm|svg)$/.test(storageKey)) {
    return null;
  }
  const filePath = path.join(getLocalMediaDir(), storageKey);
  if (!fs.existsSync(filePath)) return null;

  const ext = path.extname(storageKey).toLowerCase();
  const mimeMap: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.svg': 'image/svg+xml',
  };
  return { filePath, mimeType: mimeMap[ext] ?? 'application/octet-stream' };
}
