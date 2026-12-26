import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

let cachedDevKey: Buffer | null = null;

const parseKey = (raw: string) =>
  /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : crypto.createHash('sha256').update(raw, 'utf8').digest();

function resolveMasterKey(): Buffer {
  const raw = process.env.MASTER_KEY?.trim();
  if (raw) return parseKey(raw);
  if (process.env.NODE_ENV === 'production' && process.env.DEMO_MODE !== 'true') {
    throw new Error('MASTER_KEY must be set in production (64-char hex via `openssl rand -hex 32`).');
  }
  if (!cachedDevKey) {
    // Deterministic per-host dev/demo key so restarts keep local dev tokens readable.
    cachedDevKey = crypto
      .createHash('sha256')
      .update(`ownvero-social-dev-key:${process.cwd()}`, 'utf8')
      .digest();
  }
  return cachedDevKey;
}

/** The current key, then the one it replaces while a change of MASTER_KEY is under way. */
function readingKeys(): Buffer[] {
  const previous = process.env.MASTER_KEY_PREVIOUS?.trim();
  return previous ? [resolveMasterKey(), parseKey(previous)] : [resolveMasterKey()];
}

export function encryptSecret(plaintext: string): string {
  const key = resolveMasterKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptWith(keys: Buffer[], ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Malformed encrypted payload');
  }
  const [iv, tag, data] = parts.slice(1).map((part) => Buffer.from(part, 'base64url'));
  let failure: unknown;
  for (const key of keys) {
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv!, { authTagLength: AUTH_TAG_BYTES });
      decipher.setAuthTag(tag!);
      return Buffer.concat([decipher.update(data!), decipher.final()]).toString('utf8');
    } catch (err) {
      failure ??= err;
    }
  }
  throw failure;
}

export const decryptSecret = (ciphertext: string): string => decryptWith(readingKeys(), ciphertext);

/** Saves a value again under the current key. Null when it already is. */
export function reencryptSecret(ciphertext: string): string | null {
  try {
    decryptWith([resolveMasterKey()], ciphertext);
    return null;
  } catch {
    return encryptSecret(decryptSecret(ciphertext));
  }
}

const linkMac = (key: Buffer, message: string) =>
  crypto
    .createHmac('sha256', Buffer.from(crypto.hkdfSync('sha256', key, '', 'ownvero media link v1', 32)))
    .update(message)
    .digest();

/** Signs media links with a key derived from MASTER_KEY, so a link says nothing about the key itself. */
export const signLink = (message: string): string => linkMac(resolveMasterKey(), message).toString('base64url');

export function verifyLink(message: string, signature: string): boolean {
  const given = Buffer.from(signature, 'base64url');
  return readingKeys().some((key) => {
    const expected = linkMac(key, message);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt!, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex!, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function signWebhookPayload(secret: string, timestamp: string, rawBody: string): string {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(`${timestamp}.${rawBody}`);
  return `sha256=${hmac.digest('hex')}`;
}
