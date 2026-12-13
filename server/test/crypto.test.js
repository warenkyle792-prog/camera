import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  verifyPassword,
  encryptTemplate,
  decryptTemplate,
  cosineSimilarity,
  randomId,
} from '../src/lib/crypto.js';

test('hashPassword produces a scrypt hash that verifies', () => {
  const hash = hashPassword('correct horse battery staple');
  assert.match(hash, /^scrypt\$\d+\$\d+\$\d+\$/);
  assert.ok(verifyPassword('correct horse battery staple', hash));
  assert.equal(verifyPassword('wrong password', hash), false);
});

test('the same password hashes differently each time (unique salt)', () => {
  const a = hashPassword('same-password-123');
  const b = hashPassword('same-password-123');
  assert.notEqual(a, b);
  assert.ok(verifyPassword('same-password-123', a));
  assert.ok(verifyPassword('same-password-123', b));
});

test('short passwords are rejected', () => {
  assert.throws(() => hashPassword('short'), /at least 8 characters/);
});

test('verifyPassword never throws on malformed input', () => {
  assert.equal(verifyPassword('whatever', ''), false);
  assert.equal(verifyPassword('whatever', 'not-a-hash'), false);
  assert.equal(verifyPassword(null, 'scrypt$16384$8$1$AAAA$BBBB'), false);
});

test('facial templates round-trip through AES-256-GCM', () => {
  const embedding = Array.from({ length: 128 }, (_, i) => Math.sin(i) * 0.5);
  const stored = encryptTemplate(embedding);
  assert.equal(typeof stored, 'string');
  assert.ok(stored.length > 100);

  const back = decryptTemplate(stored);
  assert.equal(back.length, 128);
  for (let i = 0; i < 128; i += 1) {
    assert.ok(Math.abs(back[i] - embedding[i]) < 1e-9, `index ${i} differs`);
  }
});

test('the same embedding encrypts to a different ciphertext every time', () => {
  const e = Array.from({ length: 128 }, () => 0.1);
  assert.notEqual(encryptTemplate(e), encryptTemplate(e));
});

test('a tampered template fails to decrypt', () => {
  const stored = Buffer.from(encryptTemplate(Array.from({ length: 128 }, () => 0.2)), 'base64');
  stored[stored.length - 1] ^= 0xff;
  assert.throws(() => decryptTemplate(stored.toString('base64')));
});

test('cosineSimilarity behaves as expected', () => {
  const a = [1, 0, 0];
  assert.ok(Math.abs(cosineSimilarity(a, a) - 1) < 1e-9);
  assert.ok(Math.abs(cosineSimilarity(a, [0, 1, 0])) < 1e-9);
  assert.ok(cosineSimilarity(a, [-1, 0, 0]) < 0);
  assert.equal(cosineSimilarity(a, [1, 0]), 0, 'length mismatch returns 0');
  assert.equal(cosineSimilarity([0, 0], [1, 1]), 0, 'zero vector returns 0');
});

test('cosineSimilarity ranks the correct employee highest', () => {
  const enrolled = Array.from({ length: 128 }, (_, i) => Math.cos(i * 0.7));
  const impostor = Array.from({ length: 128 }, (_, i) => Math.sin(i * 1.9));
  const observation = enrolled.map((v) => v + (Math.random() - 0.5) * 0.02);

  const genuine = cosineSimilarity(observation, enrolled);
  const other = cosineSimilarity(observation, impostor);
  assert.ok(genuine > other, `genuine ${genuine} should beat impostor ${other}`);
  assert.ok(genuine > 0.9);
});

test('randomId returns unique hex strings', () => {
  const ids = new Set(Array.from({ length: 50 }, () => randomId()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[0-9a-f]+$/);
});
