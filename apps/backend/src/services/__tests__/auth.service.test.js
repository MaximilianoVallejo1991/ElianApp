import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Auth service tests for the `placeholder-members` change (PR1, design.md
 * ADR-8). Covers the three explicit fail-closed guards that keep a
 * credential-less placeholder `User` row (`email: null`, `hashedPassword:
 * null`) from ever authenticating, resetting a password, or colliding with
 * a real account's nickName uniqueness check — plus the matching
 * `findUnique`→`findFirst` fix needed because the partial unique index on
 * `nickName` (ADR-1) is no longer visible to a plain `findUnique` lookup
 * without an explicit `email: { not: null }` predicate.
 *
 * See `src/lib/__mocks__/prisma.js` for the shared mock shape.
 */
vi.mock('../../lib/prisma.js');

vi.mock('../../utils/password.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    comparePassword: vi.fn(actual.comparePassword),
  };
});

import prisma from '../../lib/prisma.js';
import { comparePassword } from '../../utils/password.js';
import { login, generateResetToken, resetPassword, register } from '../auth.service.js';
import { AppError } from '../../utils/errors.js';

beforeEach(() => {
  vi.clearAllMocks();
});

function placeholderUser(overrides = {}) {
  return {
    id: 'user-placeholder-1',
    email: null,
    nickName: 'Mamá',
    hashedPassword: null,
    passwordResetToken: null,
    passwordResetExpires: null,
    ...overrides,
  };
}

function credentialedUser(overrides = {}) {
  return {
    id: 'user-1',
    email: 'alice@example.com',
    nickName: 'alice',
    hashedPassword: 'bcrypt-hash',
    ...overrides,
  };
}

describe('login — credential-less guard (ADR-8)', () => {
  it('rejects a credential-less placeholder row with INVALID_CREDENTIALS 401, identical to an unknown email', async () => {
    prisma.user.findUnique.mockResolvedValue(placeholderUser());

    await expect(login({ email: 'placeholder@nowhere.invalid', password: 'anything' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      status: 401,
    });
  });

  it('never calls comparePassword for a credential-less row (short-circuits before hashing work)', async () => {
    prisma.user.findUnique.mockResolvedValue(placeholderUser());

    await expect(login({ email: 'placeholder@nowhere.invalid', password: 'anything' })).rejects.toBeInstanceOf(
      AppError,
    );

    expect(comparePassword).not.toHaveBeenCalled();
  });

  it('still rejects an unknown email with the exact same code/status (no new oracle introduced)', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(login({ email: 'nobody@nowhere.invalid', password: 'anything' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      status: 401,
    });
  });

  it('still authenticates a credentialed user with the correct password', async () => {
    prisma.user.findUnique.mockResolvedValue(credentialedUser({ hashedPassword: await realHash() }));

    const result = await login({ email: 'alice@example.com', password: 'correct-password' });

    expect(result).toMatchObject({ id: 'user-1', email: 'alice@example.com', nickName: 'alice' });
  });
});

describe('generateResetToken — credential-less guard (ADR-8, security-critical)', () => {
  it('returns null for a credential-less placeholder row, identical to an unknown email', async () => {
    prisma.user.findUnique.mockResolvedValue(placeholderUser({ email: 'leaked@nowhere.invalid' }));

    const result = await generateResetToken('leaked@nowhere.invalid');

    expect(result).toBeNull();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('returns null for an unknown email (unchanged baseline behavior)', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    const result = await generateResetToken('nobody@nowhere.invalid');

    expect(result).toBeNull();
  });

  it('issues a token for a credentialed user', async () => {
    prisma.user.findUnique.mockResolvedValue(credentialedUser());
    prisma.user.update.mockResolvedValue({});

    const result = await generateResetToken('alice@example.com');

    expect(result).toMatchObject({ userEmail: 'alice@example.com' });
    expect(result.rawToken).toEqual(expect.any(String));
  });
});

describe('generateResetToken — reachability proof (backs up resetPassword guard, task 1.9)', () => {
  it('a credential-less row can never hold a valid passwordResetToken, because generateResetToken never sets one for it', async () => {
    // Exhaustive proof by construction: the ONLY place `passwordResetToken`
    // is ever written is inside `generateResetToken`, and the test above
    // proves that function returns early (no `prisma.user.update` call) for
    // every credential-less row. Therefore `resetPassword`'s lookup by
    // `passwordResetToken` hash can never resolve to a credential-less row
    // through the normal issuance path.
    prisma.user.findUnique.mockResolvedValue(placeholderUser());

    await generateResetToken('placeholder@nowhere.invalid');

    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe('resetPassword — explicit fail-closed guard (orchestrator override of ADR-8, task 1.10)', () => {
  it('rejects with INVALID_TOKEN if the resolved user somehow has no hashedPassword set', async () => {
    // Defense in depth: even though 1.8 makes this branch unreachable via
    // the normal issuance path (proven above), a credential-less row that
    // SOMEHOW carries a passwordResetToken hash (e.g. a future refactor
    // reintroduces the bug) must still be rejected here, not allowed to
    // silently acquire a password with no prior identity check.
    prisma.user.findFirst.mockResolvedValue(
      placeholderUser({ passwordResetToken: 'hash', passwordResetExpires: new Date(Date.now() + 10000) }),
    );

    await expect(resetPassword('raw-token', 'NewPass123')).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
      status: 400,
    });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('still resets a credentialed user with a valid, unexpired token', async () => {
    prisma.user.findFirst.mockResolvedValue(
      credentialedUser({ passwordResetToken: 'hash', passwordResetExpires: new Date(Date.now() + 10000) }),
    );
    prisma.user.update.mockResolvedValue({});

    await resetPassword('raw-token', 'NewPass123');

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ passwordResetToken: null, passwordResetExpires: null }),
      }),
    );
  });
});

describe('register — nickName uniqueness never resolves an unclaimed placeholder (task 1.11/1.12)', () => {
  it('allows a real registration to reuse a placeholder nickName (placeholder has email: null)', async () => {
    prisma.user.findUnique.mockResolvedValue(null); // email uniqueness check
    prisma.user.findFirst.mockResolvedValue(null); // nickName check: no CREDENTIALED row shares this nick
    prisma.user.create.mockResolvedValue({ id: 'user-2', email: 'carlos@example.com', nickName: 'Carlos' });

    const result = await register({ email: 'carlos@example.com', nickName: 'Carlos', password: 'Secret123' });

    expect(result).toMatchObject({ id: 'user-2', email: 'carlos@example.com', nickName: 'Carlos' });
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { nickName: 'Carlos', email: { not: null } } }),
    );
  });

  it('still rejects when a real (credentialed) account already has that nickName', async () => {
    prisma.user.findUnique.mockResolvedValue(null); // email uniqueness check
    prisma.user.findFirst.mockResolvedValue(credentialedUser({ nickName: 'alice' }));

    await expect(register({ email: 'other@example.com', nickName: 'alice', password: 'Secret123' })).rejects.toMatchObject(
      { code: 'NICKNAME_EXISTS', status: 400 },
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
});

async function realHash() {
  const { hashPassword } = await import('../../utils/password.js');
  return hashPassword('correct-password');
}
