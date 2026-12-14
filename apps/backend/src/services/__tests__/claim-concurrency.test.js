import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Concurrency guard test for `consumeClaimToken` (placeholder-members, PR3,
 * design.md ADR-4). Mirrors `payment-concurrency.test.js`'s structure and
 * header disclaimer — same TOCTOU window, same barrier helper, same
 * atomicity caveat.
 *
 * IMPORTANT — what this test does and does not prove: the mocked Prisma
 * client (`src/lib/__mocks__/prisma.js`) cannot model real write
 * visibility or row locking. `$transaction` here runs its callback
 * synchronously against the same mock object, so this test proves the
 * guard's CONFLICT BRANCH under interleaving and the STRUCTURE of the
 * guarded statement (claimToken + email:null predicate inside `where`,
 * guard-before-next-statement ordering) — not Postgres-level atomicity.
 * Atomicity is a property of the SQL statement we emit
 * (`assertAtomicTransition`, utils/transitions.js); a real-Postgres
 * harness is explicitly out of scope for this change.
 *
 * `prisma.user.findUnique` serves THREE different reads inside one
 * `consumeClaimToken` call (claimToken lookup, EMAIL_EXISTS lookup,
 * post-write follow-up read). Unlike `payment-concurrency.test.js` (which
 * gets away with raw call-count sequencing because `acceptPayment` only
 * calls `payment.findUnique` twice), this test routes by inspecting
 * `where` instead, since call count alone is ambiguous here.
 *
 * This test intentionally leaves the placeholder with NO group membership
 * (`groupMember.findFirst` resolves `null`), which skips the
 * cap-check/within-group-nickname branches — those are covered by their
 * own dedicated tests in `invite.service.test.js`. This file is scoped
 * ONLY to single-use atomicity.
 */

vi.mock('../../lib/prisma.js');

import prisma from '../../lib/prisma.js';
import { consumeClaimToken } from '../invite.service.js';
import { AppError } from '../../utils/errors.js';
import { createBarrier } from './concurrency-barrier.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const rawToken = 'raw-claim-token';
const placeholderId = 'placeholder-7';
const credentials = { email: 'carlos@example.com', password: 'ChosenPass1', nickName: 'carlos_real' };

function pendingPlaceholder() {
  return {
    id: placeholderId,
    email: null,
    hashedPassword: null,
    nickName: 'Carlos',
    claimToken: 'hashed-token-value',
    claimExpires: new Date(Date.now() + 1000 * 60 * 60),
  };
}

function claimedUser() {
  return { id: placeholderId, email: credentials.email, nickName: credentials.nickName };
}

describe('consumeClaimToken — concurrency guard (single-use)', () => {
  it('double-fire consume+consume: exactly one fulfilled, one rejected with ALREADY_CLAIMED 409', async () => {
    const wait = createBarrier(2);

    // Both concurrent calls park on the SAME claimToken lookup (the read
    // that carries the state being guarded) before either reaches the
    // atomic write. Only the winner reaches the post-write follow-up read.
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) {
        await wait();
        return pendingPlaceholder();
      }
      if ('email' in where) {
        return null; // no EMAIL_EXISTS collision
      }
      return claimedUser(); // post-write follow-up read, winner only
    });

    prisma.user.findFirst.mockResolvedValue(null); // no NICKNAME_EXISTS collision
    prisma.groupMember.findFirst.mockResolvedValue(null); // no group membership
    prisma.user.updateMany
      .mockResolvedValueOnce({ count: 1 }) // winner
      .mockResolvedValue({ count: 0 }); // every loser

    const results = await Promise.allSettled([
      consumeClaimToken(rawToken, credentials),
      consumeClaimToken(rawToken, credentials),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(AppError);
    expect(rejected[0].reason).toMatchObject({ code: 'ALREADY_CLAIMED', status: 409 });

    expect(fulfilled[0].value).toMatchObject({
      id: placeholderId,
      email: credentials.email,
    });
  });

  it('asserts claimToken + email:null inside the where of the guarded write, and that the unguarded update is never used', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return pendingPlaceholder();
      if ('email' in where) return null;
      return claimedUser();
    });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.groupMember.findFirst.mockResolvedValue(null);
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await consumeClaimToken(rawToken, credentials);

    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ claimToken: expect.any(String), email: null }),
        data: expect.objectContaining({ email: credentials.email, nickName: credentials.nickName }),
      }),
    );
    // No "simplifying" this back into a JS `if` plus `update({ where: { id } })`.
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('runs the guard before the post-write follow-up read (no group membership, REMOVED-branch ordering is NOT exercised here — see the dedicated test below)', async () => {
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return pendingPlaceholder();
      if ('email' in where) return null;
      return claimedUser();
    });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.groupMember.findFirst.mockResolvedValue(null);
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await consumeClaimToken(rawToken, credentials);

    // `updateMany`'s invocation must precede the post-write follow-up
    // read's invocation of `findUnique` (its 2nd call overall: 1st is the
    // claimToken lookup, 2nd is the EMAIL_EXISTS lookup's sibling call
    // ordering is irrelevant here — what matters is the LAST findUnique
    // call, the post-write read, happens after updateMany).
    const updateManyOrder = prisma.user.updateMany.mock.invocationCallOrder[0];
    const calls = prisma.user.findUnique.mock.invocationCallOrder;
    const followUpReadOrder = calls[calls.length - 1];
    expect(updateManyOrder).toBeLessThan(followUpReadOrder);
  });

  it('runs assertAtomicTransition as the FIRST statement of the transaction, before the REMOVED-reactivation count/update (utils/transitions.js invariant)', async () => {
    const removedGroupId = 'group-9';
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if ('claimToken' in where) return pendingPlaceholder();
      if ('email' in where) return null;
      return claimedUser();
    });
    prisma.user.findFirst.mockResolvedValue(null);
    // A REMOVED membership present is the ONLY path where the ordering
    // invariant can be violated — the prior test above skips this branch
    // entirely by returning `null` here. `groupMember.findFirst` backs TWO
    // different reads here (the within-group nickname pre-check, keyed by
    // `where.groupId`, and consumeClaimToken's own membership lookup, keyed
    // by `where.userId` only), so route by shape like invite.service.test.js
    // does.
    prisma.groupMember.findFirst.mockImplementation(async ({ where }) => {
      if (where.groupId) return null; // no in-group nickname collision
      return { groupId: removedGroupId, userId: placeholderId, status: 'REMOVED' };
    });
    prisma.groupMember.count.mockResolvedValue(1); // room available
    prisma.groupMember.update.mockResolvedValue({});
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    await consumeClaimToken(rawToken, credentials);

    const updateManyOrder = prisma.user.updateMany.mock.invocationCallOrder[0];
    const countOrder = prisma.groupMember.count.mock.invocationCallOrder[0];
    const memberUpdateOrder = prisma.groupMember.update.mock.invocationCallOrder[0];

    expect(updateManyOrder).toBeLessThan(countOrder);
    expect(updateManyOrder).toBeLessThan(memberUpdateOrder);
  });
});
