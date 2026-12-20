import { beforeAll, describe, expect, it } from 'vitest';

beforeAll(() => {
  process.env.APP_SECRET = 'test-secret-that-is-long-enough-1234567890';
});

describe('crypto helpers', () => {
  it('encrypts and decrypts secrets', async () => {
    const { encryptSecret, decryptSecret } = await import('../src/lib/crypto.js');
    const payload = encryptSecret('sk-or-v1-example-key');
    expect(payload.startsWith('v1.')).toBe(true);
    expect(payload).not.toContain('sk-or-v1');
    expect(decryptSecret(payload)).toBe('sk-or-v1-example-key');
  });

  it('rejects tampered secrets', async () => {
    const { encryptSecret, decryptSecret } = await import('../src/lib/crypto.js');
    const payload = encryptSecret('hello');
    const tampered = `${payload.slice(0, -2)}aa`;
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it('hashes tokens deterministically and masks hints', async () => {
    const { hashToken, generateToken, hintSecret } = await import('../src/lib/crypto.js');
    const token = generateToken('nim');
    expect(token.startsWith('nim_')).toBe(true);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(token);
    expect(hintSecret('sk-or-v1-abcdefgh')).toBe('sk-o…efgh');
  });
});
