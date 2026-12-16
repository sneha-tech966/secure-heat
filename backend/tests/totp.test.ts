import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRecoveryCodes, generateTotpSecret, totpCode, verifyTotp } from '../src/utils/totp.js';

test('TOTP secret generation, code computation, and ±1 step window verification', () => {
  const secret = generateTotpSecret();
  assert.ok(secret.length >= 16);
  const now = 1_700_000_000_000;
  const code = totpCode(secret, now);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotp(secret, code, now), true);
  assert.equal(verifyTotp(secret, code, now + 30_000), true);
  assert.equal(verifyTotp(secret, '000000', now), false);
});

test('generateRecoveryCodes produces unique 8-char hex codes', () => {
  const codes = generateRecoveryCodes(8);
  assert.equal(codes.length, 8);
  assert.equal(new Set(codes).size, 8);
  for (const c of codes) assert.match(c, /^[0-9A-F]{8}$/);
});
