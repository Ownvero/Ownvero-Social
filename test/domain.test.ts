import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decryptSecret,
  encryptSecret,
  generatePkcePair,
  hashPassword,
  signWebhookPayload,
  verifyPassword,
} from '../src/server/crypto';
import {
  computeNextQueueSlot,
  computeNextRepeatDate,
  computeRetryDelayMs,
} from '../src/server/domain/queue';
import { buildDeterministicStudioResult, splitIntoThread } from '../src/server/domain/ai-studio';
import { validateVariantContent } from '../src/shared/contracts';
import { instagramStandaloneAdapter } from '../src/server/providers/instagram-standalone';
import { xAdapter } from '../src/server/providers/social-adapters';

test('AES-256-GCM credential vault encrypts, decrypts, and rejects tampering', () => {
  const secret = 'IGQWRN-live-token-sample-998877';
  const encrypted = encryptSecret(secret);
  assert.ok(encrypted.startsWith('v1:'));
  assert.notEqual(encrypted, secret);
  assert.equal(decryptSecret(encrypted), secret);

  // Tampering with ciphertext must throw authentication error
  const tampered = encrypted.slice(0, -2) + (encrypted.endsWith('aa') ? 'bb' : 'aa');
  assert.throws(() => decryptSecret(tampered));
});

test('scrypt password hashing verifies matching password and rejects wrong password', () => {
  const hash = hashPassword('StrongPassphrase!2026');
  assert.ok(hash.startsWith('scrypt:'));
  assert.equal(verifyPassword('StrongPassphrase!2026', hash), true);
  assert.equal(verifyPassword('WrongPassword', hash), false);
});

test('PKCE pair and HMAC webhook signatures are well-formed', () => {
  const pkce = generatePkcePair();
  assert.ok(pkce.codeVerifier.length >= 40);
  assert.ok(pkce.codeChallenge.length >= 40);
  assert.notEqual(pkce.codeVerifier, pkce.codeChallenge);

  const sig = signWebhookPayload('whsec_test', '1734700000', '{"ok":true}');
  assert.ok(sig.startsWith('sha256='));
  assert.equal(sig.length, 'sha256='.length + 64);
});

test('computeNextQueueSlot picks the next unoccupied weekly slot', () => {
  const mondayMorning = new Date('2026-12-21T08:00:00.000Z'); // Monday
  const slots = [
    { day: 1, time: '09:00' },
    { day: 1, time: '14:00' },
  ];
  const first = computeNextQueueSlot(slots, [], mondayMorning);
  assert.equal(first.toISOString(), '2026-12-21T09:00:00.000Z');

  // When 09:00 is already booked, advance to 14:00
  const second = computeNextQueueSlot(slots, [first], mondayMorning);
  assert.equal(second.toISOString(), '2026-12-21T14:00:00.000Z');
});

test('computeNextRepeatDate and exponential retry delays', () => {
  const base = new Date('2026-12-20T10:00:00.000Z');
  assert.equal(computeNextRepeatDate(base, 'NONE'), null);
  assert.equal(computeNextRepeatDate(base, 'WEEKLY')?.toISOString(), '2026-12-27T10:00:00.000Z');
  assert.equal(computeNextRepeatDate(base, 'BIWEEKLY')?.toISOString(), '2027-01-03T10:00:00.000Z');
  assert.equal(computeRetryDelayMs(1), 60_000);
  assert.equal(computeRetryDelayMs(2), 240_000);
  assert.equal(computeRetryDelayMs(5), null);
});

test('validateVariantContent enforces platform character limits and format compatibility', () => {
  const overX = validateVariantContent('x', 'POST', [
    { id: '1', text: 'a'.repeat(281), mediaIds: [] },
  ]);
  assert.ok(overX.some((i) => i.severity === 'error' && i.message.includes('280')));

  const badFormat = validateVariantContent('x', 'REEL', [
    { id: '1', text: 'hello', mediaIds: [] },
  ]);
  assert.ok(badFormat.some((i) => i.severity === 'error' && i.message.includes('REEL')));

  const igWarning = validateVariantContent('instagram-standalone', 'POST', [
    { id: '1', text: 'Caption without media', mediaIds: [] },
  ]);
  assert.ok(igWarning.some((i) => i.severity === 'warning'));
});

test('AI Content Studio splits long X posts into threads within 280 chars', () => {
  const longText =
    'First sentence explains our launch. Second sentence explains why creators hate linking Facebook Pages just to schedule Reels. Third sentence breaks down the exact OAuth flow and AES-256-GCM credential vault. Fourth sentence covers multi-channel repurposing across 9 networks cleanly.';
  const chunks = splitIntoThread(longText, 160);
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 160, `Expected <= 160 chars, got ${chunk.length}`);
  }

  const out = buildDeterministicStudioResult({
    brief: longText,
    tone: 'direct',
    targetProviders: ['instagram-standalone', 'x', 'linkedin'],
    cta: 'Try Ownvero Social',
  });
  assert.equal(out.hooks.length, 4);
  assert.equal(out.drafts.length, 3);
});

test('OAuth authorization URLs build exact scopes, PKCE challenge, and redirect URIs', () => {
  process.env.INSTAGRAM_STANDALONE_APP_ID = 'ig_app_123';
  process.env.INSTAGRAM_STANDALONE_APP_SECRET = 'ig_sec_456';
  const igUrl = new URL(
    instagramStandaloneAdapter.buildAuthUrl({
      origin: 'https://social.ownvero.com',
      state: 'st_abc',
      codeChallenge: 'cc_123',
      codeVerifier: 'cv_123',
    })
  );
  assert.equal(igUrl.hostname, 'www.instagram.com');
  assert.equal(igUrl.searchParams.get('client_id'), 'ig_app_123');
  assert.equal(
    igUrl.searchParams.get('redirect_uri'),
    'https://social.ownvero.com/api/v1/oauth/instagram-standalone/callback'
  );
  assert.ok(igUrl.searchParams.get('scope')?.includes('instagram_business_content_publish'));

  process.env.X_CLIENT_ID = 'x_id_123';
  process.env.X_CLIENT_SECRET = 'x_sec_456';
  const xUrl = new URL(
    xAdapter.buildAuthUrl({
      origin: 'https://social.ownvero.com',
      state: 'st_xyz',
      codeChallenge: 'cc_999',
      codeVerifier: 'cv_999',
    })
  );
  assert.equal(xUrl.searchParams.get('code_challenge'), 'cc_999');
  assert.equal(xUrl.searchParams.get('code_challenge_method'), 'S256');
});
