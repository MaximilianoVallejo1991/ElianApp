import { describe, it, expect } from 'vitest';
import { comparePassword } from '../password.js';

describe('comparePassword — credential-less guard (placeholder-members ADR-8)', () => {
  it('returns false without throwing when hash is null (credential-less placeholder row)', async () => {
    await expect(comparePassword('anything', null)).resolves.toBe(false);
  });

  it('returns false without throwing when hash is undefined', async () => {
    await expect(comparePassword('anything', undefined)).resolves.toBe(false);
  });
});
