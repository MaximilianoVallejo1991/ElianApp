import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Invite service tests for the `placeholder-members` change (PR3, design.md
 * ADR-3/ADR-4). Covers the claim flow: `generateClaimLink`,
 * `validateClaimToken`, `consumeClaimToken`.
 *
 * The claim token is a SEPARATE flow from the group invite token tested
 * elsewhere in this service (see `generateInviteLink`'s own cross-reference
 * comment) — it is user-scoped and single-use, where the invite token is
 * group-scoped and deliberately multi-use for 7 days. Do not merge these
 * two flows back together.
 *
 * Single-use concurrency (the atomic-transition race) is covered
 * separately in `claim-concurrency.test.js`, mirroring
 * `payment-concurrency.test.js`'s structure.
 *
 * See `src/lib/__mocks__/prisma.js` for the shared mock shape.
 */
vi.mock('../../lib/prisma.js');

import prisma from '../../lib/prisma.js';
import { generateClaimLink, validateClaimToken, consumeClaimToken } from '../invite.service.js';
import { AppError } from '../../utils/errors.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const groupId = 'group-1';
const ownerId = 'owner-1';
const placeholderId = 'placeholder-1';

function ownedGroup() {
  return { id: groupId, ownerId };
}

function placeholderMembership() {
  return { groupId, userId: placeholderId, status: 'ACTIVE' };
}

function unclaimedPlaceholder(overrides = {}) {
  return {
    id: placeholderId,
    email: null,
    hashedPassword: null,
    nickName: 'Carlos',
    claimToken: 'hashed-token-value',
    claimExpires: new Date(Date.now() + 1000 * 60 * 60),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
//  generateClaimLink (task 3.1)
// ---------------------------------------------------------------------------

describe('generateClaimLink', () => {
  it('rejects a non-owner with FORBIDDEN', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());

    await expect(generateClaimLink(groupId, placeholderId, 'not-owner')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('rejects NOT_FOUND when the group does not exist', async () => {
    prisma.group.findUnique.mockResolvedValue(null);

    await expect(generateClaimLink(groupId, placeholderId, ownerId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('rejects NOT_FOUND when the target is not a member of this group (authorization boundary, targetUserId is untrusted)', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue(null);

    await expect(generateClaimLink(groupId, 'someone-elses-user-id', ownerId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('rejects NOT_A_PLACEHOLDER when the target already has credentials (already claimed)', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue(placeholderMembership());
    prisma.user.findUnique.mockResolvedValue({
      id: placeholderId,
      email: 'already-claimed@example.com',
      hashedPassword: 'hashed-value',
      nickName: 'Carlos',
    });

    await expect(generateClaimLink(groupId, placeholderId, ownerId)).rejects.toMatchObject({
      code: 'NOT_A_PLACEHOLDER',
      status: 400,
    });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('stores sha256(rawToken) on the User row, returns the raw token exactly once, and sets claimExpires to +24h', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue(placeholderMembership());
    prisma.user.findUnique.mockResolvedValue(unclaimedPlaceholder());
    prisma.user.update.mockResolvedValue({});

    const before = Date.now();
    const result = await generateClaimLink(groupId, placeholderId, ownerId);
    const after = Date.now();

    expect(result.token).toEqual(expect.any(String));
    expect(result.token.length).toBeGreaterThan(0);
    expect(result.url).toContain(result.token);

    // Storage is hashed — invite's token is stored RAW (acceptable for a
    // low-value multi-use link); the claim token is identity-takeover
    // grade and MUST be hashed at rest (design.md ADR-4).
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: placeholderId },
        data: expect.objectContaining({
          claimToken: expect.any(String),
          claimExpires: expect.any(Date),
        }),
      }),
    );
    const [[{ data }]] = prisma.user.update.mock.calls;
    expect(data.claimToken).not.toEqual(result.token);

    const expiresAtMs = result.expiresAt.getTime();
    expect(expiresAtMs).toBeGreaterThanOrEqual(before + 24 * 60 * 60 * 1000 - 1000);
    expect(expiresAtMs).toBeLessThanOrEqual(after + 24 * 60 * 60 * 1000 + 1000);
  });
});

// ---------------------------------------------------------------------------
//  validateClaimToken (task 3.3)
// ---------------------------------------------------------------------------

describe('validateClaimToken', () => {
  it('rejects an unknown token with INVALID_TOKEN', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(validateClaimToken('unknown-token')).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
      status: 404,
    });
  });

  it('rejects an expired token with TOKEN_EXPIRED', async () => {
    prisma.user.findUnique.mockResolvedValue(
      unclaimedPlaceholder({ claimExpires: new Date(Date.now() - 1000) }),
    );

    await expect(validateClaimToken('some-raw-token')).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
      status: 410,
    });
  });

  it('returns the bound placeholder info for a valid token', async () => {
    prisma.user.findUnique.mockResolvedValue(unclaimedPlaceholder());
    prisma.groupMember.findFirst.mockResolvedValue(placeholderMembership());
    prisma.group.findUnique.mockResolvedValue({ id: groupId, name: 'Roommates' });

    const result = await validateClaimToken('some-raw-token');

    expect(result).toMatchObject({ userId: placeholderId, nickName: 'Carlos' });
  });

  it('resolves the group through the placeholder\'s own membership, matching consumeClaimToken, and returns groupId/groupName alongside userId/nickName', async () => {
    prisma.user.findUnique.mockResolvedValue(unclaimedPlaceholder());
    prisma.groupMember.findFirst.mockResolvedValue(placeholderMembership());
    prisma.group.findUnique.mockResolvedValue({ id: groupId, name: 'Roommates' });

    const result = await validateClaimToken('some-raw-token');

    expect(result).toEqual({
      userId: placeholderId,
      nickName: 'Carlos',
      groupId,
      groupName: 'Roommates',
    });
    expect(prisma.groupMember.findFirst).toHaveBeenCalledWith({ where: { userId: placeholderId } });
    expect(prisma.group.findUnique).toHaveBeenCalledWith({ where: { id: groupId } });
  });
});

// ---------------------------------------------------------------------------
//  consumeClaimToken (tasks 3.5, 3.9, 3.11)
// ---------------------------------------------------------------------------

describe('consumeClaimToken', () => {
  const validCredentials = { email: 'carlos@example.com', password: 'ChosenPass1', nickName: 'carlos_real' };

  function mockNoCollisions() {
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.groupMember.findFirst.mockResolvedValue(null);
  }

  it('rejects an unknown token with INVALID_TOKEN and makes no write', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(consumeClaimToken('unknown-token', validCredentials)).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
      status: 404,
    });
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('rejects an expired token with TOKEN_EXPIRED and changes no credentials (task 3.9)', async () => {
    prisma.user.findUnique.mockResolvedValue(
      unclaimedPlaceholder({ claimExpires: new Date(Date.now() - 1000) }),
    );

    await expect(consumeClaimToken('raw-token', validCredentials)).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
      status: 410,
    });
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('rejects EMAIL_EXISTS before any write when the email already belongs to a real account', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder();
      if ('email' in where) return { id: 'some-other-user', email: validCredentials.email };
      return null;
    });
    mockNoCollisions();

    await expect(consumeClaimToken('raw-token', validCredentials)).rejects.toMatchObject({
      code: 'EMAIL_EXISTS',
      status: 400,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('rejects NICKNAME_EXISTS (global, credentialed rows) before any write', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder();
      if ('email' in where) return null;
      return null;
    });
    prisma.user.findFirst.mockResolvedValue({ id: 'other-real-user', nickName: validCredentials.nickName, email: 'other@example.com' });
    prisma.groupMember.findFirst.mockResolvedValue(null);

    await expect(consumeClaimToken('raw-token', validCredentials)).rejects.toMatchObject({
      code: 'NICKNAME_EXISTS',
      status: 400,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();

    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { nickName: validCredentials.nickName, email: { not: null } } }),
    );
  });

  it('rejects NICKNAME_EXISTS (within the claimer\'s own group) before any write, and passes the claimer\'s id as excludeUserId', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder();
      if ('email' in where) return null;
      return null;
    });
    prisma.user.findFirst.mockResolvedValue(null); // no global credentialed collision
    prisma.groupMember.findFirst.mockImplementation(async ({ where }) => {
      if (where.groupId) {
        // isNicknameTakenInGroup's query — collision found
        return { groupId, userId: 'some-other-member', status: 'ACTIVE' };
      }
      // consumeClaimToken's own membership lookup (by userId only)
      return placeholderMembership();
    });

    await expect(consumeClaimToken('raw-token', validCredentials)).rejects.toMatchObject({
      code: 'NICKNAME_EXISTS',
      status: 400,
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();

    const inGroupCall = prisma.groupMember.findFirst.mock.calls.find(([arg]) => arg.where.groupId);
    expect(inGroupCall[0].where).toMatchObject({ groupId, userId: { not: placeholderId } });
  });

  it('does not self-collide when the claimer keeps their own current nickName (excludeUserId self-exclusion)', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder({ nickName: 'Carlos' });
      if ('email' in where) return null;
      return { id: placeholderId, email: validCredentials.email, nickName: 'Carlos' };
    });
    prisma.user.findFirst.mockResolvedValue(null);
    // No OTHER member shares this name once self is excluded.
    prisma.groupMember.findFirst.mockImplementation(async ({ where }) => {
      if (where.groupId) return null;
      return placeholderMembership();
    });
    prisma.$transaction.mockImplementation(async (cb) => cb(prisma));
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    const result = await consumeClaimToken('raw-token', { ...validCredentials, nickName: 'Carlos' });

    expect(result).toMatchObject({ id: placeholderId });
  });

  it('re-checks the within-group nickname inside the transaction (with tx), immediately before the atomic write, narrowing but not closing the race window', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder();
      if ('email' in where) return null;
      return { id: placeholderId, email: validCredentials.email, nickName: validCredentials.nickName };
    });
    prisma.user.findFirst.mockResolvedValue(null); // no global credentialed collision
    // `groupMember.findFirst` backs the within-group nickname check — it
    // must run TWICE: once before the transaction (the pre-check) and once
    // again inside it (the re-check), both finding no collision.
    prisma.groupMember.findFirst.mockImplementation(async ({ where }) => {
      if (where.groupId) return null;
      return placeholderMembership(); // consumeClaimToken's own membership lookup
    });
    prisma.$transaction.mockImplementation(async (cb) => cb(prisma));
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    const result = await consumeClaimToken('raw-token', validCredentials);

    expect(result).toMatchObject({ id: placeholderId });

    const inGroupCalls = prisma.groupMember.findFirst.mock.calls
      .map((args, i) => ({ args, order: prisma.groupMember.findFirst.mock.invocationCallOrder[i] }))
      .filter(({ args: [arg] }) => arg.where.groupId);

    expect(inGroupCalls).toHaveLength(2);

    const inTransactionRecheckOrder = inGroupCalls[1].order;
    const updateManyOrder = prisma.user.updateMany.mock.invocationCallOrder[0];
    expect(inTransactionRecheckOrder).toBeLessThan(updateManyOrder);
  });

  it('happy path: sets credentials on the SAME User.id and clears the token', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder();
      if ('email' in where) return null;
      return { id: placeholderId, email: validCredentials.email, nickName: validCredentials.nickName };
    });
    mockNoCollisions();
    prisma.$transaction.mockImplementation(async (cb) => cb(prisma));
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    const result = await consumeClaimToken('raw-token', validCredentials);

    expect(result).toMatchObject({ id: placeholderId, email: validCredentials.email, nickName: validCredentials.nickName });
    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: placeholderId, email: null }),
        data: expect.objectContaining({
          email: validCredentials.email,
          nickName: validCredentials.nickName,
          claimToken: null,
          claimExpires: null,
        }),
      }),
    );
  });

  it('ACTIVE placeholder claims successfully even at a full (10-member) group — cap check is skipped (task 3.11)', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder();
      if ('email' in where) return null;
      return { id: placeholderId, email: validCredentials.email, nickName: validCredentials.nickName };
    });
    mockNoCollisions();
    prisma.groupMember.findFirst.mockImplementation(async ({ where }) => {
      if (where.groupId) return null;
      return placeholderMembership(); // status: ACTIVE
    });
    prisma.$transaction.mockImplementation(async (cb) => cb(prisma));
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.groupMember.count.mockResolvedValue(10); // group IS full

    const result = await consumeClaimToken('raw-token', validCredentials);

    expect(result).toMatchObject({ id: placeholderId });
    expect(prisma.groupMember.count).not.toHaveBeenCalled();
  });

  it('REMOVED placeholder re-checks the cap and fails GROUP_FULL when the group is already full (task 3.11)', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder();
      if ('email' in where) return null;
      return null;
    });
    mockNoCollisions();
    prisma.groupMember.findFirst.mockImplementation(async ({ where }) => {
      if (where.groupId) return null;
      return { ...placeholderMembership(), status: 'REMOVED' };
    });
    prisma.$transaction.mockImplementation(async (cb) => cb(prisma));
    prisma.groupMember.count.mockResolvedValue(10); // group is full
    // `assertAtomicTransition` runs FIRST in the transaction (Fix: ordering
    // invariant, utils/transitions.js) — it must succeed here so the cap
    // re-check that follows is what actually produces GROUP_FULL. In a real
    // Postgres transaction the whole thing rolls back together; this mock
    // cannot model that, so the meaningful assertion below is that the
    // REMOVED-reactivation write never runs, not that the guard's write was
    // skipped.
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await expect(consumeClaimToken('raw-token', validCredentials)).rejects.toMatchObject({
      code: 'GROUP_FULL',
      status: 400,
    });
    expect(prisma.groupMember.update).not.toHaveBeenCalled();
  });

  it('REMOVED placeholder reactivates and claims successfully when the group has room', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return unclaimedPlaceholder();
      if ('email' in where) return null;
      return { id: placeholderId, email: validCredentials.email, nickName: validCredentials.nickName };
    });
    mockNoCollisions();
    prisma.groupMember.findFirst.mockImplementation(async ({ where }) => {
      if (where.groupId) return null;
      return { ...placeholderMembership(), status: 'REMOVED' };
    });
    prisma.$transaction.mockImplementation(async (cb) => cb(prisma));
    prisma.groupMember.count.mockResolvedValue(5); // room available
    prisma.groupMember.update.mockResolvedValue({});
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    const result = await consumeClaimToken('raw-token', validCredentials);

    expect(result).toMatchObject({ id: placeholderId });
    expect(prisma.groupMember.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { groupId_userId: { groupId, userId: placeholderId } },
        data: expect.objectContaining({ status: 'ACTIVE' }),
      }),
    );
  });
});
