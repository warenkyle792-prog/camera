import crypto from 'node:crypto';
import { config } from '../config.js';

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };

/**
 * Hash a password with scrypt. Format: scrypt$N$r$p$salt$hash (all base64url).
 * No native dependency, works on any Windows/Linux laptop.
 */
export function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    const err = new Error('Password must be at least 8 characters.');
    err.status = 422;
    throw err;
  }
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password.normalize('NFKC'), salt, SCRYPT_PARAMS.keylen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    maxmem: 256 * 1024 * 1024,
  });
  return [
    'scrypt',
    SCRYPT_PARAMS.N,
    SCRYPT_PARAMS.r,
    SCRYPT_PARAMS.p,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, N, r, p, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    const derived = crypto.scryptSync(String(password).normalize('NFKC'), salt, expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 256 * 1024 * 1024,
    });
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Facial-template encryption (AES-256-GCM)                            */
/* ------------------------------------------------------------------ */

function templateKey() {
  if (config.templateKey) return crypto.createHash('sha256').update(config.templateKey).digest();
  // Deterministic fallback so the app runs out of the box; set
  // RADA_TEMPLATE_ENCRYPTION_KEY for a dedicated key in production.
  return crypto.createHash('sha256')
    .update(`rada-face-template-v1|${config.supabaseServiceRoleKey}`)
    .digest();
}

/** Encrypt a numeric embedding array to a base64 string for storage. */
export function encryptTemplate(embedding) {
  const key = templateKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(embedding));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('v1'), iv, tag, ciphertext]).toString('base64');
}

/** Decrypt a stored template back to a Float32Array-like number array. */
export function decryptTemplate(payload) {
  const buf = Buffer.from(String(payload), 'base64');
  const version = buf.subarray(0, 2).toString('utf8');
  if (version !== 'v1') throw new Error('Unsupported template version');
  const iv = buf.subarray(2, 14);
  const tag = buf.subarray(14, 30);
  const ciphertext = buf.subarray(30);
  const decipher = crypto.createDecipheriv('aes-256-gcm', templateKey(), iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8'));
}

/* ------------------------------------------------------------------ */
/* Embedding maths                                                     */
/* ------------------------------------------------------------------ */

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function randomId(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}
