import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { UPLOAD_CHUNK_BYTES, UPLOAD_MAX_BYTES, UPLOAD_MAX_IMAGE_BYTES } from '@/shared/contracts';
import { getAppOrigin } from './db';
import { randomId, signLink, verifyLink } from './crypto';
import { PermanentPublishError } from './providers/types';

const ALLOWED_MIME_TYPES: Record<string, { ext: string; kind: 'image' | 'video' }> = {
  'image/jpeg': { ext: '.jpg', kind: 'image' },
  'image/png': { ext: '.png', kind: 'image' },
  'image/webp': { ext: '.webp', kind: 'image' },
  'image/gif': { ext: '.gif', kind: 'image' },
  'video/mp4': { ext: '.mp4', kind: 'video' },
  'video/quicktime': { ext: '.mov', kind: 'video' },
  'video/webm': { ext: '.webm', kind: 'video' },
};

const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
};

const STALE_PART_MS = 24 * 60 * 60_000;

/** A client mistake (bad type, bad size, bad offset) as opposed to a server failure. */
export class MediaInputError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

/** Browsers send an empty or non-standard type for some files, so fall back to the extension. */
export function resolveUploadMimeType(filename: string, reported: string): string {
  const type = reported.toLowerCase().split(';')[0]!.trim();
  if (ALLOWED_MIME_TYPES[type]) return type;
  const byExtension = MIME_BY_EXTENSION[path.extname(filename).toLowerCase()];
  if (byExtension) return byExtension;
  throw new MediaInputError(
    `Unsupported media type "${type || path.extname(filename) || 'unknown'}". Allowed: JPEG, PNG, WebP, GIF, MP4, MOV, WebM.`
  );
}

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

export interface StoredMedia {
  id: string;
  kind: 'image' | 'video';
  mimeType: string;
  storageDriver: 'local' | 's3';
  storageKey: string;
  publicUrl: string;
  bytes: number;
  filename: string;
}

function getS3(): { client: S3Client; bucket: string } | null {
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    bucket,
    client: new S3Client({
      region: process.env.S3_REGION || 'auto',
      endpoint: process.env.S3_ENDPOINT || undefined,
      credentials: { accessKeyId, secretAccessKey },
      // The library's newer default wraps uploads in a checksum format that not every S3-compatible store reads.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    }),
  };
}

export const isObjectStorageConfigured = () => getS3() !== null;

/** Long enough for a platform to fetch and process a video more than once, short enough that a leaked link soon dies. */
export const PLATFORM_LINK_SECONDS = 2 * 60 * 60;
export const API_LINK_SECONDS = 60 * 60;

export interface MediaLocation {
  storageDriver: string;
  storageKey: string;
  /** Only used for files that were never stored by this app. */
  publicUrl?: string;
}

/** The address signed-in people use. It works only with their session, so it needs no expiry. */
export function memberMediaPath(media: MediaLocation): string {
  if (media.storageDriver !== 'local' && media.storageDriver !== 's3') return media.publicUrl ?? '';
  return `/api/v1/media/file/${path.basename(media.storageKey)}`;
}

export async function presignObject(storageKey: string, seconds: number): Promise<string> {
  const s3 = getS3();
  if (!s3) throw new PermanentPublishError('This file is in object storage, but the S3 settings are missing on the server.');
  return getSignedUrl(s3.client, new GetObjectCommand({ Bucket: s3.bucket, Key: storageKey }), { expiresIn: seconds });
}

/** A link that works for anyone who has it, until it expires. For platforms and API clients. */
export async function signedMediaUrl(media: MediaLocation, seconds: number): Promise<string> {
  if (media.storageDriver === 's3') return presignObject(media.storageKey, seconds);
  if (media.storageDriver !== 'local') return media.publicUrl ?? '';
  const expires = Math.floor(Date.now() / 1000) + seconds;
  const signature = signLink(`${media.storageKey}\n${expires}`);
  return `${getAppOrigin()}${memberMediaPath(media)}?expires=${expires}&signature=${signature}`;
}

export function isValidMediaLink(fileName: string, params: URLSearchParams): boolean {
  const expires = params.get('expires') ?? '';
  return (
    /^\d{1,12}$/.test(expires) &&
    Number(expires) * 1000 > Date.now() &&
    verifyLink(`${fileName}\n${expires}`, params.get('signature') ?? '')
  );
}

function partPath(workspaceId: string, uploadId: string): string {
  if (!/^med_[a-f0-9]{20}$/.test(uploadId) || !/^[a-zA-Z0-9_-]+$/.test(workspaceId)) {
    throw new MediaInputError('Invalid upload id.');
  }
  // The workspace is part of the name, so one tenant can never append to another tenant's upload.
  return path.join(getLocalMediaDir(), `${workspaceId}__${uploadId}.part`);
}

function removeStaleParts(): void {
  const dir = getLocalMediaDir();
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.part') && !name.startsWith('tmp_')) continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full, { throwIfNoEntry: false });
    if (stat && Date.now() - stat.mtimeMs > STALE_PART_MS) fs.rmSync(full, { force: true });
  }
}

/**
 * Puts a finished file into permanent storage without reading it into memory. The part file stays until
 * discardUpload, so when the reply to the last chunk is lost, sending that chunk again just repeats this.
 */
async function finalizeFile(
  sourcePath: string,
  input: { id: string; workspaceId: string; filename: string; mimeType: string; bytes: number }
): Promise<StoredMedia> {
  const meta = ALLOWED_MIME_TYPES[input.mimeType]!;
  const base = {
    id: input.id,
    kind: meta.kind,
    mimeType: input.mimeType,
    bytes: input.bytes,
    filename: sanitizeFilename(input.filename),
  };

  const s3 = getS3();
  if (s3) {
    const storageKey = `${input.workspaceId}/${input.id}${meta.ext}`;
    await s3.client.send(
      new PutObjectCommand({
        Bucket: s3.bucket,
        Key: storageKey,
        Body: fs.createReadStream(sourcePath),
        ContentLength: input.bytes,
        ContentType: input.mimeType,
      })
    );
    // Kept so an older version of the app still finds its files after a rollback. Nothing hands it out.
    const publicBase = (process.env.S3_PUBLIC_BASE_URL || `https://${s3.bucket}.s3.amazonaws.com`).replace(/\/+$/, '');
    return { ...base, storageDriver: 's3', storageKey, publicUrl: `${publicBase}/${storageKey}` };
  }

  const storageKey = `${input.id}${meta.ext}`;
  const target = path.join(getLocalMediaDir(), storageKey);
  try {
    fs.linkSync(sourcePath, target);
  } catch (err) {
    // EEXIST: a repeat of the last chunk. Otherwise the disk has no hard links, so move the file.
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') fs.renameSync(sourcePath, target);
  }
  return {
    ...base,
    storageDriver: 'local',
    storageKey,
    publicUrl: `${getAppOrigin()}/api/v1/media/file/${storageKey}`,
  };
}

/** Kept free so that a big upload cannot stop the rest of the server. */
const DISK_RESERVE_BYTES = 256 * 1024 * 1024;
const DISK_FULL = 'The server is out of storage space. Delete old videos in Media and try again.';

function freeDiskBytes(): number {
  const { bavail, bsize } = fs.statfsSync(getLocalMediaDir());
  return bavail * bsize;
}

/**
 * Appends one chunk of a file. Only the chunk is ever held in memory, so upload size does not
 * affect server memory. Re-sending a chunk after a lost response is safe.
 */
export async function appendUploadChunk(input: {
  workspaceId: string;
  uploadId: string | null;
  /** The id to start with, when it was already reserved. */
  newUploadId?: string;
  filename: string;
  mimeType: string;
  offset: number;
  totalBytes: number;
  chunk: Uint8Array;
}): Promise<{ uploadId: string; receivedBytes: number; stored: StoredMedia | null }> {
  const { offset, totalBytes, chunk } = input;
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 1 || totalBytes > UPLOAD_MAX_BYTES) {
    throw new MediaInputError(
      `File size must be between 1 byte and ${UPLOAD_MAX_BYTES / (1024 * 1024)} MB.`,
      413
    );
  }
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    chunk.byteLength === 0 ||
    chunk.byteLength > UPLOAD_CHUNK_BYTES ||
    offset + chunk.byteLength > totalBytes
  ) {
    throw new MediaInputError('Invalid upload chunk.');
  }
  const mimeType = resolveUploadMimeType(input.filename, input.mimeType);
  if (ALLOWED_MIME_TYPES[mimeType]!.kind === 'image' && totalBytes > UPLOAD_MAX_IMAGE_BYTES) {
    throw new MediaInputError(`Photos can be up to ${UPLOAD_MAX_IMAGE_BYTES / (1024 * 1024)} MB.`, 413);
  }

  if (!input.uploadId) {
    if (offset !== 0) throw new MediaInputError('Upload id is required after the first chunk.');
    removeStaleParts();
    if (freeDiskBytes() < totalBytes + DISK_RESERVE_BYTES) throw new MediaInputError(DISK_FULL, 413);
  }
  const uploadId = input.uploadId ?? input.newUploadId ?? randomId('med');
  const target = partPath(input.workspaceId, uploadId);
  if (!input.uploadId) fs.writeFileSync(target, '');

  const existing = fs.statSync(target, { throwIfNoEntry: false });
  if (!existing || offset > existing.size) {
    throw new MediaInputError('This upload was interrupted. Please upload the file again.', 409);
  }

  const handle = await fs.promises.open(target, 'r+');
  try {
    // Never shortened: a delayed copy of an earlier chunk may arrive after later ones.
    for (let done = 0; done < chunk.byteLength; ) {
      done += (await handle.write(chunk, done, chunk.byteLength - done, offset + done)).bytesWritten;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOSPC') throw err;
    fs.rmSync(target, { force: true });
    throw new MediaInputError(DISK_FULL, 413);
  } finally {
    await handle.close();
  }

  const receivedBytes = fs.statSync(target, { throwIfNoEntry: false })?.size ?? 0;
  if (offset + chunk.byteLength < totalBytes) return { uploadId, receivedBytes, stored: null };
  if (receivedBytes !== totalBytes) throw new MediaInputError('This upload was interrupted. Please upload the file again.', 409);

  const stored = await finalizeFile(target, {
    id: uploadId,
    workspaceId: input.workspaceId,
    filename: input.filename,
    mimeType,
    bytes: totalBytes,
  });
  return { uploadId, receivedBytes, stored };
}

/** How much of an unfinished upload has arrived, or null when there is none. */
export function getUploadedBytes(workspaceId: string, uploadId: string): number | null {
  return fs.statSync(partPath(workspaceId, uploadId), { throwIfNoEntry: false })?.size ?? null;
}

/** Called once the file is recorded in the library. */
export function discardUpload(workspaceId: string, uploadId: string): void {
  fs.rmSync(partPath(workspaceId, uploadId), { force: true });
}

/** A converted photo behind an expiring link, for platforms that download it themselves. */
export async function hostTemporaryImage(jpeg: Uint8Array): Promise<{ publicUrl: string; remove: () => Promise<void> }> {
  const id = randomId('tmp');
  const file = path.join(getLocalMediaDir(), `${id}.part`);
  fs.writeFileSync(file, jpeg);
  try {
    const stored = await finalizeFile(file, {
      id,
      workspaceId: 'converted',
      filename: 'photo.jpg',
      mimeType: 'image/jpeg',
      bytes: jpeg.byteLength,
    });
    return { publicUrl: await signedMediaUrl(stored, PLATFORM_LINK_SECONDS), remove: () => deleteStoredMedia(stored.storageDriver, stored.storageKey) };
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export async function deleteStoredMedia(driver: string, storageKey: string): Promise<void> {
  if (driver === 'local') {
    const resolved = resolveLocalMediaFile(storageKey);
    if (resolved) fs.rmSync(resolved.filePath, { force: true });
  } else if (driver === 's3') {
    const s3 = getS3();
    if (s3) await s3.client.send(new DeleteObjectCommand({ Bucket: s3.bucket, Key: storageKey }));
  }
}

export interface UploadSource {
  size: number;
  /** For tools that read from disk themselves. Only valid until close. */
  filePath: string;
  read(start: number, end: number): Promise<Uint8Array<ArrayBuffer>>;
  /** The whole file, streamed from disk when sent. Only valid until close. */
  blob(): Promise<Blob>;
  close(): Promise<void>;
}

/** Opens an asset for sending to a provider piece by piece. Remote files are spooled to disk first. */
export async function openMediaForUpload(publicUrl: string): Promise<UploadSource> {
  const localKey = publicUrl.match(/\/api\/v1\/media\/file\/([^/?#]+)(?:\?|$)/)?.[1];
  let filePath: string;
  let temporary = false;

  if (localKey) {
    const resolved = resolveLocalMediaFile(localKey);
    if (!resolved) {
      throw new PermanentPublishError(
        'The media file is no longer on the server (it was removed when the server restarted). Upload it again and create a new post.'
      );
    }
    filePath = resolved.filePath;
  } else {
    const res = await fetch(publicUrl);
    if (!res.ok || !res.body) throw new Error(`Could not read the stored file (${res.status}).`);
    filePath = path.join(os.tmpdir(), `${randomId('spool')}.bin`);
    temporary = true;
    try {
      await pipeline(
        Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
        fs.createWriteStream(/*turbopackIgnore: true*/ filePath)
      );
    } catch (err) {
      fs.rmSync(filePath, { force: true });
      throw err;
    }
  }

  const handle = await fs.promises.open(/*turbopackIgnore: true*/ filePath, 'r');
  const { size } = await handle.stat();
  return {
    size,
    filePath,
    async read(start, end) {
      const out = new Uint8Array(end - start);
      let filled = 0;
      while (filled < out.byteLength) {
        const { bytesRead } = await handle.read(out, filled, out.byteLength - filled, start + filled);
        if (bytesRead === 0) throw new Error('The media file ended unexpectedly.');
        filled += bytesRead;
      }
      return out;
    },
    blob: () => fs.openAsBlob(/*turbopackIgnore: true*/ filePath),
    async close() {
      await handle.close();
      if (temporary) fs.rmSync(filePath, { force: true });
    },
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
