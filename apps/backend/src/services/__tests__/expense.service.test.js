import { vi, describe, it, expect, beforeEach } from 'vitest';

// Vitest auto-mock convention: `src/lib/__mocks__/prisma.js` is substituted
// in for every import of `../../lib/prisma.js` below. See that file for the
// shared mock shape (extended in PR 3 with expense.create/update and the
// expenseSplit model).
vi.mock('../../lib/prisma.js');

// Partial mock of the pure split-math module: only `calculatePercentageSplits`
// is wrapped in a `vi.fn()` (still delegating to the real implementation by
// default). This lets one test override it with `mockReturnValueOnce` to
// simulate "what if the pure function had a latent bug" — proving the
// service-layer defense-in-depth sum guard (Fix A) catches it independently
// of calculatePercentageSplits' own internal guard. Every other test in this
// file exercises the real split math untouched.
vi.mock('../../utils/splits.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    calculatePercentageSplits: vi.fn(actual.calculatePercentageSplits),
    calculateCollectiveSplits: vi.fn(actual.calculateCollectiveSplits),
  };
});

import prisma from '../../lib/prisma.js';
import { calculatePercentageSplits, calculateCollectiveSplits } from '../../utils/splits.js';
import { createExpense, updateExpense } from '../expense.service.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createExpense — computeSplits re-validation (ADR-6, Fix A)', () => {
  const groupId = 'group-1';
  const userId = 'user-1';

  const baseGroup = { id: groupId, balanceMode: 'DYNAMIC', status: 'ACTIVE', ownerId: 'owner-1' };
  const activeMembership = { status: 'ACTIVE', isFrozen: false };

  it('rejects a PERCENTAGE expense when participantIds filters the splits below 100% (existing calculatePercentageSplits guard, PR 1)', async () => {
    prisma.group.findUnique.mockResolvedValue(baseGroup);
    prisma.groupMember.findUnique.mockResolvedValue(activeMembership);
    prisma.groupMember.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: 'u2' },
      { userId: 'u3' },
      { userId: 'u4' },
    ]);

    const data = {
      amount: 1000,
      description: 'Dinner',
      category: 'FOOD',
      payerId: userId,
      splitType: 'PERCENTAGE',
      splits: [
        { userId: 'u1', percentage: 25 },
        { userId: 'u2', percentage: 25 },
        { userId: 'u3', percentage: 25 },
        { userId: 'u4', percentage: 25 },
      ],
      participantIds: ['u1', 'u2', 'u3'],
    };

    await expect(createExpense(groupId, data, userId)).rejects.toMatchObject({
      code: 'INVALID_SPLITS',
      status: 400,
    });
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });

  it('rejects via the generic amount-sum guard when calculatePercentageSplits returns a mismatched sum (defense-in-depth, Fix A)', async () => {
    prisma.group.findUnique.mockResolvedValue(baseGroup);
    prisma.groupMember.findUnique.mockResolvedValue(activeMembership);
    // Item 4's adjacent-gap fix (3.7/3.8) now validates membership for every
    // PERCENTAGE request, even without participantIds — both splits' userIds
    // must be active members for this test to reach the sum guard it exists
    // to prove.
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }]);

    calculatePercentageSplits.mockReturnValueOnce([
      { userId: 'u1', amount: 10, percentage: 50 },
      { userId: 'u2', amount: 10, percentage: 50 },
    ]);

    const data = {
      amount: 100,
      description: 'Dinner',
      category: 'FOOD',
      payerId: userId,
      splitType: 'PERCENTAGE',
      splits: [
        { userId: 'u1', percentage: 50 },
        { userId: 'u2', percentage: 50 },
      ],
    };

    await expect(createExpense(groupId, data, userId)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });

  it('still creates a valid PERCENTAGE expense when the (unfiltered) splits correctly sum to the amount', async () => {
    prisma.group.findUnique.mockResolvedValue(baseGroup);
    prisma.groupMember.findUnique.mockResolvedValue(activeMembership);
    // Item 4's adjacent-gap fix now validates membership unconditionally.
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }]);
    prisma.expense.create.mockResolvedValue({ id: 'expense-1' });

    const data = {
      amount: 100,
      description: 'Dinner',
      category: 'FOOD',
      payerId: userId,
      splitType: 'PERCENTAGE',
      splits: [
        { userId: 'u1', percentage: 50 },
        { userId: 'u2', percentage: 50 },
      ],
    };

    await createExpense(groupId, data, userId);

    expect(prisma.expense.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          splits: {
            create: [
              { userId: 'u1', amount: 50, percentage: 50 },
              { userId: 'u2', amount: 50, percentage: 50 },
            ],
          },
        }),
      }),
    );
  });
});

describe('createExpense — COLLECTIVE orphan-item rejection (ADR-13, expanded scope)', () => {
  const groupId = 'group-1';
  const userId = 'user-1';
  const baseGroup = { id: groupId, balanceMode: 'DYNAMIC', status: 'ACTIVE', ownerId: 'owner-1' };
  const activeMembership = { status: 'ACTIVE', isFrozen: false };

  it('rejects with INVALID_PARTICIPANTS when an item references a userId outside participantIds, creating nothing', async () => {
    prisma.group.findUnique.mockResolvedValue(baseGroup);
    prisma.groupMember.findUnique.mockResolvedValue(activeMembership);
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'A' }, { userId: 'B' }]);

    const data = {
      amount: 150,
      description: 'Dinner',
      category: 'FOOD',
      payerId: userId,
      splitType: 'COLLECTIVE',
      participantIds: ['A', 'B'],
      items: [
        { userId: 'A', amount: 50 },
        { userId: 'B', amount: 50 },
        { userId: 'D', amount: 50 }, // D is not in participantIds
      ],
    };

    await expect(createExpense(groupId, data, userId)).rejects.toMatchObject({
      code: 'INVALID_PARTICIPANTS',
      status: 400,
    });
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });
});

describe('createExpense — COLLECTIVE split-sum guard (ADR-12, defense-in-depth, task 3.2)', () => {
  const groupId = 'group-1';
  const userId = 'user-1';
  const baseGroup = { id: groupId, balanceMode: 'DYNAMIC', status: 'ACTIVE', ownerId: 'owner-1' };
  const activeMembership = { status: 'ACTIVE', isFrozen: false };

  it('rejects via the generic amount-sum guard when calculateCollectiveSplits returns a mismatched sum', async () => {
    // Items pass ADR-13's rejection (both inside participantIds) and sum to
    // the total, so the COMPLETED branch runs calculateCollectiveSplits —
    // mocked here to simulate a latent bug in that pure function, proving
    // assertSplitsSumToTotal (shared with computeSplits/generateSplits)
    // catches it independently, same pattern as the PERCENTAGE test above.
    prisma.group.findUnique.mockResolvedValue(baseGroup);
    prisma.groupMember.findUnique.mockResolvedValue(activeMembership);
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'A' }, { userId: 'B' }]);
    prisma.expense.create.mockResolvedValue({ id: 'expense-1' });

    calculateCollectiveSplits.mockReturnValueOnce([
      { userId: 'A', amount: 50 },
      { userId: 'B', amount: 50 },
    ]);

    const data = {
      amount: 150,
      description: 'Dinner',
      category: 'FOOD',
      payerId: userId,
      splitType: 'COLLECTIVE',
      participantIds: ['A', 'B'],
      items: [
        { userId: 'A', amount: 75 },
        { userId: 'B', amount: 75 },
      ],
    };

    await expect(createExpense(groupId, data, userId)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });
    expect(prisma.expenseSplit.createMany).not.toHaveBeenCalled();
  });
});

describe('createExpense — EQUAL membership validation (item 4, ADR-16)', () => {
  const groupId = 'group-1';
  const userId = 'user-1';
  const baseGroup = { id: groupId, balanceMode: 'DYNAMIC', status: 'ACTIVE', ownerId: 'owner-1' };
  const activeMembership = { status: 'ACTIVE', isFrozen: false };

  it('rejects an EQUAL expense whose participantIds contains a non-member (covers both createExpense and updateExpense call paths — one shared computeSplits code path, one representative case)', async () => {
    prisma.group.findUnique.mockResolvedValue(baseGroup);
    prisma.groupMember.findUnique.mockResolvedValue(activeMembership);
    prisma.groupMember.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: 'u2' },
      { userId: 'u3' },
    ]);

    const data = {
      amount: 90,
      description: 'Dinner',
      category: 'FOOD',
      payerId: userId,
      splitType: 'EQUAL',
      participantIds: ['u1', 'u2', 'u4'], // u4 is not an active member
    };

    await expect(createExpense(groupId, data, userId)).rejects.toMatchObject({
      code: 'INVALID_PARTICIPANTS',
      status: 400,
    });
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });
});

describe('createExpense — PERCENTAGE adjacent membership gap (item 4, user-confirmed fold-in)', () => {
  const groupId = 'group-1';
  const userId = 'user-1';
  const baseGroup = { id: groupId, balanceMode: 'DYNAMIC', status: 'ACTIVE', ownerId: 'owner-1' };
  const activeMembership = { status: 'ACTIVE', isFrozen: false };

  it('rejects a PERCENTAGE expense with explicit splits and NO participantIds when a split references a non-member', async () => {
    prisma.group.findUnique.mockResolvedValue(baseGroup);
    prisma.groupMember.findUnique.mockResolvedValue(activeMembership);
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }]);

    const data = {
      amount: 100,
      description: 'Dinner',
      category: 'FOOD',
      payerId: userId,
      splitType: 'PERCENTAGE',
      splits: [
        { userId: 'u1', percentage: 50 },
        { userId: 'u9', percentage: 50 }, // u9 is not a member; no participantIds supplied
      ],
    };

    await expect(createExpense(groupId, data, userId)).rejects.toMatchObject({
      code: 'INVALID_PARTICIPANTS',
      status: 400,
    });
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });
});

describe('updateExpense — partial-update splits fallback (Fix A companion)', () => {
  const expenseId = 'expense-1';
  const groupId = 'group-1';
  const userId = 'payer-1';

  const baseExisting = {
    id: expenseId,
    groupId,
    payerId: userId,
    createdById: userId,
    deletedAt: null,
  };

  it("falls back to the expense's existing persisted percentage splits when data.splits is omitted, re-deriving them against the new amount", async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'PERCENTAGE',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 60, percentage: 60 },
      { userId: 'u2', amount: 40, percentage: 40 },
    ]);
    // Both u1 and u2 are still active members — the new membership filter
    // (Bug 1 fix) is a no-op in this scenario.
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 200 }, userId);

    expect(prisma.expenseSplit.findMany).toHaveBeenCalledWith({ where: { expenseId } });
    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: expenseId },
        data: expect.objectContaining({
          amount: 200,
          splits: {
            create: [
              { userId: 'u1', amount: 120, percentage: 60 },
              { userId: 'u2', amount: 80, percentage: 40 },
            ],
          },
        }),
      }),
    );
  });

  it('keeps the share of a participant who has since left when the amount changes (PERCENTAGE)', async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'PERCENTAGE',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 60, percentage: 60 },
      { userId: 'u2', amount: 40, percentage: 40 },
    ]);
    // Only u1 is still an active member — u2 left the group.
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }]);
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 200 }, userId);

    expect(prisma.expense.update.mock.calls[0][0].data.splits.create).toEqual([
      { userId: 'u1', amount: 120, percentage: 60 },
      { userId: 'u2', amount: 80, percentage: 40 },
    ]);
  });

  it('does not fall back when data.splits is explicitly provided alongside a new amount', async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'PERCENTAGE',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    // Item 4's adjacent-gap fix now validates every explicit split's userId
    // against active membership, even with no participantIds in the body.
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u9' }]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 0 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(
      expenseId,
      { amount: 50, splits: [{ userId: 'u9', percentage: 100 }] },
      userId,
    );

    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          splits: { create: [{ userId: 'u9', amount: 50, percentage: 100 }] },
        }),
      }),
    );
  });

  it('an amount-only update on an EQUAL expense still re-derives from active members (fallback split content is ignored for EQUAL)', async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 50, percentage: null },
      { userId: 'u2', amount: 50, percentage: null },
    ]);
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 300 }, userId);

    expect(prisma.groupMember.findMany).toHaveBeenCalledWith({
      where: { groupId, status: 'ACTIVE' },
      select: { userId: true },
    });
    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          splits: {
            create: [
              { userId: 'u1', amount: 150, percentage: null },
              { userId: 'u2', amount: 150, percentage: null },
            ],
          },
        }),
      }),
    );
  });

  it('(Bug 2 regression) preserves the ORIGINAL EQUAL participant subset on a partial update instead of re-splitting across every current active member', async () => {
    // EQUAL expense originally created with a subset of 2 out of 5 group
    // members (u1, u2). A `PUT { amount }`-only update must still split
    // only between u1/u2 — not recalculate across all 5 current members.
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 50, percentage: null },
      { userId: 'u2', amount: 50, percentage: null },
    ]);
    // The group now has 5 active members — u3/u4/u5 never owed anything on
    // this expense and must not be assigned a share of it.
    prisma.groupMember.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: 'u2' },
      { userId: 'u3' },
      { userId: 'u4' },
      { userId: 'u5' },
    ]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 300 }, userId);

    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          splits: {
            create: [
              { userId: 'u1', amount: 150, percentage: null },
              { userId: 'u2', amount: 150, percentage: null },
            ],
          },
        }),
      }),
    );
  });

  it('keeps the original EQUAL participants on an amount change even if all of them have left', async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 50, percentage: null },
      { userId: 'u2', amount: 50, percentage: null },
    ]);
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u3' }]);
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 300 }, userId);

    expect(prisma.expense.update.mock.calls[0][0].data.splits.create).toEqual([
      { userId: 'u1', amount: 150, percentage: null },
      { userId: 'u2', amount: 150, percentage: null },
    ]);
  });

  it('(Bug 3 regression) does NOT query persisted ExpenseSplit rows for a COLLECTIVE partial update', async () => {
    // COLLECTIVE expenses are not recalculated through this fallback —
    // computeSplits has no COLLECTIVE branch — so the splits reconstruction
    // query would be entirely wasted here.
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'COLLECTIVE',
      participantIds: ['u1', 'u2'],
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });

    await expect(updateExpense(expenseId, { amount: 500 }, userId)).rejects.toMatchObject({
      code: 'INVALID_SPLITS',
      status: 400,
    });
    expect(prisma.expenseSplit.findMany).not.toHaveBeenCalled();
  });

  it('(Second addendum regression — Bug 1) PUT { amount, splits: [] } on an EQUAL expense must still preserve the original participant subset, not fall back to every active member', async () => {
    // EQUAL expense originally split only between u1/u2 in a 5-member group.
    // Sending the whole form shape — `splits: []` (not omitted, EMPTY) —
    // must not bypass the participant-subset reconstruction: EQUAL
    // membership is driven by participantIds, never by `splits` content.
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 50, percentage: null },
      { userId: 'u2', amount: 50, percentage: null },
    ]);
    // 5 active members today — u3/u4/u5 never owed anything on this expense.
    prisma.groupMember.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: 'u2' },
      { userId: 'u3' },
      { userId: 'u4' },
      { userId: 'u5' },
    ]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 300, splits: [] }, userId);

    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          splits: {
            create: [
              { userId: 'u1', amount: 150, percentage: null },
              { userId: 'u2', amount: 150, percentage: null },
            ],
          },
        }),
      }),
    );
  });

  it('(Second addendum regression — Bug 2) PUT { participantIds } alone (no amount/splitType/splits) actually recomputes and persists the new split set', async () => {
    // EQUAL expense currently split u1/u2. Changing ONLY participantIds to
    // [u1, u3] (no amount/splitType/splits in the request body) must trigger
    // recompute — the top-level gate must look at data.participantIds, not
    // just amount/splitType/splits.
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 50, percentage: null },
      { userId: 'u2', amount: 50, percentage: null },
    ]);
    prisma.groupMember.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: 'u2' },
      { userId: 'u3' },
      { userId: 'u4' },
      { userId: 'u5' },
    ]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { participantIds: ['u1', 'u3'] }, userId);

    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          splits: {
            create: [
              { userId: 'u1', amount: 50, percentage: null },
              { userId: 'u3', amount: 50, percentage: null },
            ],
          },
        }),
      }),
    );
  });

  it('(Third addendum regression — Fix 1) PUT { amount, participantIds: [] } on an EQUAL expense must still preserve the original participant subset, not fall back to every active member', async () => {
    // Same bug class as the second addendum's `splits: []` fix, but for
    // `participantIds`: EQUAL expense originally split only between u1/u2 in
    // a 5-member group. Sending the whole form shape — `participantIds: []`
    // (not omitted, EMPTY) — must not bypass the participant-subset
    // reconstruction. `computeSplits` itself already treats an empty
    // participantIds array as "not provided" (falls back to every active
    // member), so `updateExpense` must reconstruct BEFORE handing off,
    // exactly as it does when participantIds is omitted entirely.
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 50, percentage: null },
      { userId: 'u2', amount: 50, percentage: null },
    ]);
    // 5 active members today — u3/u4/u5 never owed anything on this expense.
    prisma.groupMember.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: 'u2' },
      { userId: 'u3' },
      { userId: 'u4' },
      { userId: 'u5' },
    ]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 300, participantIds: [] }, userId);

    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          splits: {
            create: [
              { userId: 'u1', amount: 150, percentage: null },
              { userId: 'u2', amount: 150, percentage: null },
            ],
          },
        }),
      }),
    );
  });

  it('splits an EQUAL expense among an explicit, non-empty participantIds', async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    // Item 4: EQUAL now validates a caller-provided participantIds against
    // active membership (participantIdsAreCallerProvided defaults true here —
    // this call is NOT the reconstruction path).
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u3' }]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { participantIds: ['u1', 'u3'] }, userId);

    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          splits: {
            create: [
              { userId: 'u1', amount: 50, percentage: null },
              { userId: 'u3', amount: 50, percentage: null },
            ],
          },
        }),
      }),
    );
  });

  it('leaves the split rows alone when participantIds matches the persisted PERCENTAGE splits', async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'PERCENTAGE',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 60, percentage: 60 },
      { userId: 'u2', amount: 40, percentage: 40 },
    ]);
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { participantIds: ['u1', 'u2'] }, userId);

    expect(prisma.expenseSplit.deleteMany).not.toHaveBeenCalled();
    expect(prisma.expense.update.mock.calls[0][0].data.splits).toBeUndefined();
  });

  it('PUT { amount } on an EQUAL expense keeps a participant who has since left the group', async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 50, percentage: null },
      { userId: 'u2', amount: 50, percentage: null },
    ]);
    // u2 has left the group — only u1 remains active.
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }]);
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 200 }, userId);

    expect(prisma.expense.update.mock.calls[0][0].data.splits.create).toEqual([
      { userId: 'u1', amount: 100, percentage: null },
      { userId: 'u2', amount: 100, percentage: null },
    ]);
  });

  it('(item 5) PUT { amount, splits: [] } on a PERCENTAGE expense reconstructs from persisted splits instead of failing closed with INVALID_SPLITS', async () => {
    prisma.expense.findUnique.mockResolvedValue({
      ...baseExisting,
      amount: 100,
      splitType: 'PERCENTAGE',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.expenseSplit.findMany.mockResolvedValue([
      { userId: 'u1', amount: 60, percentage: 60 },
      { userId: 'u2', amount: 40, percentage: 40 },
    ]);
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }]);
    prisma.expenseSplit.deleteMany.mockResolvedValue({ count: 2 });
    prisma.expense.update.mockResolvedValue({ id: expenseId });

    await updateExpense(expenseId, { amount: 300, splits: [] }, userId);

    expect(prisma.expenseSplit.findMany).toHaveBeenCalledWith({ where: { expenseId } });
    expect(prisma.expense.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: 300,
          splits: {
            create: [
              { userId: 'u1', amount: 180, percentage: 60 },
              { userId: 'u2', amount: 120, percentage: 40 },
            ],
          },
        }),
      }),
    );
  });
});

describe('updateExpense — changing the payer', () => {
  const userId = 'payer-1';
  const existing = {
    id: 'expense-1',
    groupId: 'group-1',
    payerId: userId,
    createdById: userId,
    deletedAt: null,
    amount: 100,
    splitType: 'EQUAL',
  };
  const active = { status: 'ACTIVE', isFrozen: false };

  beforeEach(() => {
    prisma.expense.findUnique.mockResolvedValue(existing);
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.groupMember.findUnique.mockResolvedValue(active);
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u2' }]);
    prisma.expense.update.mockResolvedValue({ id: 'expense-1' });
  });

  const savedData = () => prisma.expense.update.mock.calls[0][0].data;

  it.each([
    ['splits are recalculated', { amount: 200, participantIds: ['u1', 'u2'] }],
    ['only metadata changes', { description: 'Lunch' }],
  ])('saves the new payer when %s', async (_name, data) => {
    await updateExpense('expense-1', { ...data, payerId: 'u2' }, userId);

    expect(savedData().payerId).toBe('u2');
  });

  it.each([
    ['is not a group member', null, 'NOT_MEMBER'],
    ['has left the group', { status: 'LEFT', isFrozen: false }, 'NOT_MEMBER'],
    ['is frozen', { status: 'ACTIVE', isFrozen: true }, 'MEMBER_FROZEN'],
  ])('rejects a new payer who %s', async (_name, membership, code) => {
    prisma.groupMember.findUnique.mockResolvedValue(membership);

    await expect(updateExpense('expense-1', { payerId: 'u2' }, userId)).rejects.toMatchObject({ code });
    expect(prisma.expense.update).not.toHaveBeenCalled();
  });

  it('does not re-validate an unchanged payer who has since left or been frozen', async () => {
    prisma.groupMember.findUnique.mockResolvedValue({ status: 'LEFT', isFrozen: true });

    await updateExpense('expense-1', { description: 'Lunch', payerId: userId }, userId);

    expect(savedData().description).toBe('Lunch');
    expect(prisma.groupMember.findUnique).not.toHaveBeenCalled();
  });
});

describe('updateExpense — a participant leaving never changes existing splits', () => {
  const userId = 'payer-1';

  // u2 has left the group; the expense was split between u1 and u2.
  function givenExpense(overrides = {}, splits = [
    { userId: 'u1', amount: 50, percentage: null },
    { userId: 'u2', amount: 50, percentage: null },
  ]) {
    prisma.expense.findUnique.mockResolvedValue({
      id: 'expense-1',
      groupId: 'group-1',
      payerId: userId,
      createdById: userId,
      deletedAt: null,
      amount: 100,
      splitType: 'EQUAL',
      sharedCosts: 0,
      participantIds: [],
      ...overrides,
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
    prisma.groupMember.findUnique.mockResolvedValue({ status: 'ACTIVE', isFrozen: false });
    prisma.groupMember.findMany.mockResolvedValue([{ userId: 'u1' }, { userId: 'u3' }]);
    prisma.expenseSplit.findMany.mockResolvedValue(splits);
    prisma.expense.update.mockResolvedValue({ id: 'expense-1' });
  }

  const percentageSplits = [
    { userId: 'u1', amount: 70, percentage: 70 },
    { userId: 'u2', amount: 30, percentage: 30 },
  ];
  const savedData = () => prisma.expense.update.mock.calls[0][0].data;

  // The full body the edit form sends.
  const equalForm = (overrides) => ({
    amount: 100,
    description: 'Lunch',
    category: 'DRINKS',
    payerId: 'u3',
    date: '2026-12-11T00:00:00.000Z',
    splitType: 'EQUAL',
    participantIds: ['u2', 'u1'],
    splits: [{ userId: 'u2' }, { userId: 'u1' }],
    ...overrides,
  });
  const percentageForm = (u1, u2) => ({
    amount: 100,
    splitType: 'PERCENTAGE',
    participantIds: ['u1', 'u2'],
    splits: [
      { userId: 'u1', percentage: u1 },
      { userId: 'u2', percentage: u2 },
    ],
  });

  it.each([
    ['an EQUAL expense', {}, undefined, equalForm()],
    ['a PERCENTAGE expense', { splitType: 'PERCENTAGE' }, percentageSplits, percentageForm(70, 30)],
    [
      'a COLLECTIVE expense',
      { splitType: 'COLLECTIVE', participantIds: ['u1', 'u2'], sharedCosts: 10 },
      [],
      {
        amount: 100,
        description: 'Lunch',
        splitType: 'COLLECTIVE',
        sharedCosts: 10,
        participantIds: ['u1', 'u2'],
      },
    ],
  ])('leaves the split rows of %s untouched when nothing split-related changes', async (_n, existing, splits, data) => {
    givenExpense(existing, splits);

    await updateExpense('expense-1', data, userId);

    expect(prisma.expenseSplit.deleteMany).not.toHaveBeenCalled();
    expect(savedData().splits).toBeUndefined();
  });

  it('accepts a departed participant already on the expense when the amount changes', async () => {
    givenExpense();

    await updateExpense('expense-1', equalForm({ amount: 300, participantIds: ['u1', 'u2'] }), userId);

    expect(savedData().splits.create).toEqual([
      { userId: 'u1', amount: 150, percentage: null },
      { userId: 'u2', amount: 150, percentage: null },
    ]);
  });

  it('accepts new percentages for a departed participant already on the expense', async () => {
    givenExpense({ splitType: 'PERCENTAGE' }, percentageSplits);

    await updateExpense('expense-1', percentageForm(50, 50), userId);

    expect(savedData().splits.create).toEqual([
      { userId: 'u1', amount: 50, percentage: 50 },
      { userId: 'u2', amount: 50, percentage: 50 },
    ]);
  });

  it.each([
    ['EQUAL', { participantIds: ['u1', 'gone'] }],
    [
      'PERCENTAGE',
      {
        splitType: 'PERCENTAGE',
        splits: [
          { userId: 'u1', percentage: 50 },
          { userId: 'gone', percentage: 50 },
        ],
      },
    ],
  ])('still rejects a departed user who was not on the expense (%s)', async (_type, data) => {
    givenExpense();

    await expect(updateExpense('expense-1', data, userId)).rejects.toMatchObject({
      code: 'INVALID_PARTICIPANTS',
    });
    expect(prisma.expense.update).not.toHaveBeenCalled();
  });
});

describe('updateExpense — payer change on a closed group or period', () => {
  const userId = 'payer-1';

  function given({ groupStatus = 'ACTIVE', balanceMode = 'STATIC', periodStatus = 'OPEN' } = {}) {
    prisma.expense.findUnique.mockResolvedValue({
      id: 'expense-1',
      groupId: 'group-1',
      periodId: 'period-1',
      payerId: userId,
      createdById: userId,
      deletedAt: null,
      amount: 100,
      splitType: 'EQUAL',
    });
    prisma.group.findUnique.mockResolvedValue({ ownerId: 'owner-1', balanceMode, status: groupStatus });
    prisma.period.findUnique.mockResolvedValue({ id: 'period-1', status: periodStatus });
    prisma.groupMember.findUnique.mockResolvedValue({ status: 'ACTIVE', isFrozen: false });
    prisma.expense.update.mockResolvedValue({ id: 'expense-1' });
  }

  const changePayer = () => updateExpense('expense-1', { payerId: 'u2' }, userId);

  it.each([
    ['the group is permanently closed', { groupStatus: 'CLOSED' }, 'GROUP_CLOSED', 403],
    ['the period is closing', { periodStatus: 'CLOSING' }, 'PERIOD_FROZEN', 409],
    ['the period is closed', { periodStatus: 'CLOSED' }, 'PERIOD_FROZEN', 409],
    ['the period is final', { periodStatus: 'FINAL' }, 'PERIOD_FROZEN', 409],
  ])('rejects it when %s', async (_name, state, code, status) => {
    given(state);

    await expect(changePayer()).rejects.toMatchObject({ code, status });
    expect(prisma.expense.update).not.toHaveBeenCalled();
  });

  it.each([
    ['the period is open', {}],
    ['the group is DYNAMIC', { balanceMode: 'DYNAMIC', periodStatus: 'CLOSED' }],
  ])('allows it when %s', async (_name, state) => {
    given(state);

    await changePayer();

    expect(prisma.expense.update.mock.calls[0][0].data.payerId).toBe('u2');
  });

  it('leaves edits that keep the payer as they were', async () => {
    given({ groupStatus: 'CLOSED', periodStatus: 'CLOSED' });

    await updateExpense('expense-1', { payerId: userId, description: 'Lunch' }, userId);

    expect(prisma.expense.update).toHaveBeenCalled();
  });
});
