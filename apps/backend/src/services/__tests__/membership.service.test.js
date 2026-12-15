import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Membership service tests for the `placeholder-members` change (PR1,
 * design.md ADR-1). This file currently covers only the invite slice
 * (task 1.13/1.14): `inviteMember`'s nickName/email lookup is an
 * AUTHORIZATION path (it resolves WHO gets invited), so it must never
 * resolve an unclaimed placeholder — a placeholder has no email/password
 * and inviting it by nickName would be meaningless (it cannot accept an
 * invite). `addPlaceholder`/`renamePlaceholder`/removal coverage ship in
 * PR2 and are deliberately out of scope here.
 *
 * See `src/lib/__mocks__/prisma.js` for the shared mock shape.
 */
vi.mock('../../lib/prisma.js');

import prisma from '../../lib/prisma.js';
import { inviteMember, addPlaceholder, renamePlaceholder, removeMember, leaveGroup } from '../membership.service.js';
import { AppError } from '../../utils/errors.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const groupId = 'group-1';
const ownerId = 'owner-1';

function ownedGroup() {
  return { id: groupId, ownerId };
}

describe('inviteMember — nickName lookup never resolves an unclaimed placeholder (authorization path, task 1.13/1.14)', () => {
  it('rejects USER_NOT_FOUND when the only row matching the nickName is an unclaimed placeholder', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(1);
    // The real Prisma query filters `email: { not: null }` server-side, so
    // a placeholder (email: null) never comes back from this call even
    // though a row with that nickName exists in the table.
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(inviteMember(groupId, { nickName: 'Carlos' }, ownerId)).rejects.toMatchObject({
      code: 'USER_NOT_FOUND',
      status: 404,
    });

    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { nickName: 'Carlos', email: { not: null } } }),
    );
  });

  it('still invites a real (credentialed) user found by nickName', async () => {
    const targetUser = { id: 'user-2', email: 'bob@example.com', nickName: 'bob' };
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(1);
    prisma.user.findFirst.mockResolvedValue(targetUser);
    prisma.groupMember.findUnique.mockResolvedValue(null);
    prisma.groupMember.create.mockResolvedValue({ userId: targetUser.id, groupId, status: 'PENDING' });

    const result = await inviteMember(groupId, { nickName: 'bob' }, ownerId);

    expect(result).toMatchObject({ userId: 'user-2', groupId, status: 'PENDING' });
  });

  it('still invites a real user found by email (findUnique path unaffected — email stays globally unique)', async () => {
    const targetUser = { id: 'user-3', email: 'dana@example.com', nickName: 'dana' };
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(1);
    prisma.user.findUnique.mockResolvedValue(targetUser);
    prisma.groupMember.findUnique.mockResolvedValue(null);
    prisma.groupMember.create.mockResolvedValue({ userId: targetUser.id, groupId, status: 'PENDING' });

    const result = await inviteMember(groupId, { email: 'dana@example.com' }, ownerId);

    expect(result).toMatchObject({ userId: 'user-3', groupId, status: 'PENDING' });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { email: 'dana@example.com' } });
  });
});

describe('addPlaceholder — creates a credential-less member directly, ACTIVE immediately (PR2, task 2.1/2.2)', () => {
  it('rejects a non-owner with FORBIDDEN', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());

    await expect(addPlaceholder(groupId, { nickName: 'Carlos' }, 'not-the-owner')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
  });

  it('rejects an empty or blank nickName with VALIDATION_ERROR', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());

    await expect(addPlaceholder(groupId, { nickName: '' }, ownerId)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });
    await expect(addPlaceholder(groupId, { nickName: '   ' }, ownerId)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });
  });

  it('rejects with GROUP_FULL when the group already has MAX_GROUP_MEMBERS (10) members', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(10);

    await expect(addPlaceholder(groupId, { nickName: 'Carlos' }, ownerId)).rejects.toMatchObject({
      code: 'GROUP_FULL',
      status: 400,
    });
  });

  it('creates a credential-less User row and an ACTIVE membership inside a transaction', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(1);
    const createdUser = { id: 'placeholder-1', email: null, hashedPassword: null, nickName: 'Carlos' };
    prisma.user.create.mockResolvedValue(createdUser);
    prisma.groupMember.create.mockResolvedValue({
      groupId,
      userId: createdUser.id,
      status: 'ACTIVE',
      joinedAt: new Date('2026-01-01'),
    });

    const result = await addPlaceholder(groupId, { nickName: 'Carlos' }, ownerId);

    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ nickName: 'Carlos', email: null, hashedPassword: null }) }),
    );
    expect(prisma.groupMember.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ groupId, userId: createdUser.id, status: 'ACTIVE' }) }),
    );
    expect(result).toMatchObject({ userId: createdUser.id, groupId, status: 'ACTIVE' });
  });
});

describe('addPlaceholder — within-group display-name uniqueness (PR2 review addendum)', () => {
  // CORRECTION to the PR2 "nickName collision matrix" reasoning above: the
  // original analysis only considered the DB-level partial unique index
  // (`@@unique([nickName], where: { email: { not: null } })`, ADR-1), which
  // correctly never fires for a credential-less insert. But that is a
  // database-constraint question, not the product question: within ONE
  // group, two active members sharing a display name are indistinguishable
  // in the expense payer picker and balance views ("Carlos owes 500" /
  // "Carlos owes 300" with no way to tell them apart). That is a usability
  // rule the spec never stated, now closed here at the service layer.
  //
  // Status set matches `countCurrentMembers` EXACTLY (ACTIVE + PENDING) so
  // "counts toward the cap" and "blocks a duplicate name" stay consistent —
  // a PENDING invitee already holds a seat and will collide with the same
  // confusion the moment they accept.
  //
  // Scoped to a single group: the SAME name may still repeat ACROSS
  // different groups ("Mamá" in two separate groups) — that cross-group
  // repetition is the entire reason ADR-1 chose a partial index over a
  // global rename. See the dedicated cross-group test below.
  it('rejects a duplicate name of an existing active PLACEHOLDER in the same group', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(2);
    prisma.groupMember.findFirst.mockResolvedValue({ groupId, userId: 'placeholder-1', status: 'ACTIVE' });

    await expect(addPlaceholder(groupId, { nickName: 'Carlos' }, ownerId)).rejects.toMatchObject({
      code: 'NICKNAME_EXISTS',
      status: 400,
    });
    expect(prisma.groupMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          groupId,
          status: { in: ['ACTIVE', 'PENDING'] },
          user: { nickName: 'Carlos' },
        }),
      }),
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects a duplicate name of an existing active CREDENTIALED member in the same group', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(2);
    prisma.groupMember.findFirst.mockResolvedValue({ groupId, userId: 'user-2', status: 'ACTIVE' });

    await expect(addPlaceholder(groupId, { nickName: 'Carlos' }, ownerId)).rejects.toMatchObject({
      code: 'NICKNAME_EXISTS',
      status: 400,
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('succeeds for the same name reused in a DIFFERENT group (cross-group repetition preserved)', async () => {
    const otherGroupId = 'group-2';
    prisma.group.findUnique.mockResolvedValue({ id: otherGroupId, ownerId });
    prisma.groupMember.count.mockResolvedValue(1);
    prisma.groupMember.findFirst.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'placeholder-4', email: null, hashedPassword: null, nickName: 'Carlos' });
    prisma.groupMember.create.mockResolvedValue({ groupId: otherGroupId, userId: 'placeholder-4', status: 'ACTIVE' });

    const result = await addPlaceholder(otherGroupId, { nickName: 'Carlos' }, ownerId);

    expect(result).toMatchObject({ userId: 'placeholder-4', groupId: otherGroupId, status: 'ACTIVE' });
    expect(prisma.groupMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ groupId: otherGroupId }) }),
    );
  });

  it('succeeds when the only same-named member of the group is REMOVED (not in the ACTIVE/PENDING set)', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(1);
    // The real Prisma query filters status IN (ACTIVE, PENDING) server-side,
    // so a REMOVED same-named member never comes back from this call even
    // though a row with that name exists in the group's history.
    prisma.groupMember.findFirst.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'placeholder-5', email: null, hashedPassword: null, nickName: 'Carlos' });
    prisma.groupMember.create.mockResolvedValue({ groupId, userId: 'placeholder-5', status: 'ACTIVE' });

    const result = await addPlaceholder(groupId, { nickName: 'Carlos' }, ownerId);

    expect(result).toMatchObject({ userId: 'placeholder-5', groupId, status: 'ACTIVE' });
  });
});

describe('renamePlaceholder — owner-only rename, locked at claim (PR2, task 2.5/2.6, ADR-7)', () => {
  const targetUserId = 'placeholder-1';

  function unclaimedPlaceholder() {
    return { id: targetUserId, email: null, hashedPassword: null, nickName: 'Carlos' };
  }

  it('rejects a non-owner with FORBIDDEN', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());

    await expect(
      renamePlaceholder(groupId, targetUserId, 'Sofía', 'not-the-owner'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('rejects an empty or blank nickName with VALIDATION_ERROR', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());

    await expect(renamePlaceholder(groupId, targetUserId, '  ', ownerId)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });
  });

  it('rejects with 404 when targetUserId is not a member of THAT group (authorization boundary)', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue(null);

    await expect(renamePlaceholder(groupId, targetUserId, 'Sofía', ownerId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('rejects with FORBIDDEN once the row has been claimed (email/hashedPassword set)', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId: targetUserId, status: 'ACTIVE' });
    prisma.user.findUnique.mockResolvedValue({
      id: targetUserId,
      email: 'carlos@example.com',
      hashedPassword: 'hash',
      nickName: 'Carlos',
    });

    await expect(renamePlaceholder(groupId, targetUserId, 'Sofía', ownerId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
  });

  it('rejects with NICKNAME_EXISTS when the new nickName already belongs to another active member of the SAME group (PR2 review addendum — credentialed or placeholder, both block)', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId: targetUserId, status: 'ACTIVE' });
    prisma.user.findUnique.mockResolvedValue(unclaimedPlaceholder());
    prisma.groupMember.findFirst.mockResolvedValue({ groupId, userId: 'other-user', status: 'ACTIVE' });

    await expect(renamePlaceholder(groupId, targetUserId, 'bob', ownerId)).rejects.toMatchObject({
      code: 'NICKNAME_EXISTS',
      status: 400,
    });
    expect(prisma.groupMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          groupId,
          status: { in: ['ACTIVE', 'PENDING'] },
          userId: { not: targetUserId },
          user: { nickName: 'bob' },
        }),
      }),
    );
  });

  it('still allows renaming a placeholder to a brand-new unused name', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId: targetUserId, status: 'ACTIVE' });
    prisma.user.findUnique.mockResolvedValue(unclaimedPlaceholder());
    prisma.groupMember.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue({ id: targetUserId, email: null, nickName: 'Sofía' });

    const result = await renamePlaceholder(groupId, targetUserId, 'Sofía', ownerId);

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: targetUserId },
      data: { nickName: 'Sofía' },
    });
    expect(result).toMatchObject({ id: targetUserId, nickName: 'Sofía' });
  });

  it('does not falsely self-collide when renaming a placeholder to the name it already has (PR2 review addendum)', async () => {
    // The collision query MUST exclude the target member itself — otherwise
    // a no-op rename (or the owner re-submitting the current name) would
    // incorrectly reject with NICKNAME_EXISTS against its own row.
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId: targetUserId, status: 'ACTIVE' });
    prisma.user.findUnique.mockResolvedValue(unclaimedPlaceholder()); // nickName: 'Carlos'
    prisma.groupMember.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue({ id: targetUserId, email: null, nickName: 'Carlos' });

    const result = await renamePlaceholder(groupId, targetUserId, 'Carlos', ownerId);

    expect(prisma.groupMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: { not: targetUserId } }) }),
    );
    expect(result).toMatchObject({ id: targetUserId, nickName: 'Carlos' });
  });
});

describe('removeMember on a placeholder — REMOVED, User row/history untouched (PR2, task 2.7/2.8, ADR-6, test-only)', () => {
  it('sets the membership to REMOVED and never touches the User row (removeMember reused verbatim)', async () => {
    const placeholderId = 'placeholder-1';
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId: placeholderId, status: 'ACTIVE' });
    prisma.payment.count.mockResolvedValue(0);
    prisma.payment.findMany.mockResolvedValue([]);
    prisma.expense.findMany.mockResolvedValue([]);

    await removeMember(groupId, placeholderId, ownerId);

    expect(prisma.groupMember.update).toHaveBeenCalledWith({
      where: { groupId_userId: { groupId, userId: placeholderId } },
      data: { status: 'REMOVED' },
    });
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  // Owner-never-placeholder invariant (design.md Open Question 3): a
  // placeholder can never BE `Group.ownerId`, because `ownerId` is set by
  // the authenticated creator at group-creation time and addPlaceholder
  // never writes to `Group.ownerId`. Asserted by test, not a runtime
  // check (design.md: "Assert it with a test rather than a runtime
  // check").
  it('addPlaceholder never grants ownership — Group.ownerId is never written by placeholder creation', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(1);
    prisma.user.create.mockResolvedValue({ id: 'placeholder-9', email: null, hashedPassword: null, nickName: 'Carlos' });
    prisma.groupMember.create.mockResolvedValue({ groupId, userId: 'placeholder-9', status: 'ACTIVE' });

    const result = await addPlaceholder(groupId, { nickName: 'Carlos' }, ownerId);

    expect(prisma.group.update).not.toHaveBeenCalled();
    expect(result.userId).not.toBe(ownerId);
  });

  it('still enforces CANNOT_REMOVE_OWNER when the target IS the owner — unreachable for a placeholder in practice, since one can never become Group.ownerId', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());

    await expect(removeMember(groupId, ownerId, ownerId)).rejects.toMatchObject({
      code: 'CANNOT_REMOVE_OWNER',
      status: 400,
    });
  });
});

describe('removeMember and leaveGroup — members with debts', () => {
  const groupId = 'group-1';
  const ownerId = 'owner-1';
  const userId = 'u1';

  const expense = (payerId, amount, share) => ({
    payerId,
    amount,
    splits: [{ userId, amount: share }],
  });
  const payment = (fromUserId, toUserId, amount) => ({ fromUserId, toUserId, amount });

  function givenHistory({ pending = 0, expenses = [], payments = [] } = {}) {
    prisma.group.findUnique.mockResolvedValue({ id: groupId, ownerId });
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId, status: 'ACTIVE' });
    prisma.payment.count.mockResolvedValue(pending);
    prisma.expense.findMany.mockResolvedValue(expenses);
    prisma.payment.findMany.mockResolvedValue(payments);
  }

  it.each([
    ['has pending sent payments', { pending: 1 }],
    ['has a negative net balance', { expenses: [expense(ownerId, 100, 50)] }],
  ])('does not remove a member who %s', async (_name, history) => {
    givenHistory(history);

    await expect(removeMember(groupId, userId, ownerId)).rejects.toMatchObject({
      code: 'CANNOT_REMOVE_WITH_DEBTS',
      status: 400,
    });
    expect(prisma.groupMember.update).not.toHaveBeenCalled();
  });

  const clear = [
    ['is a creditor', { expenses: [expense(userId, 100, 50)] }],
    [
      'paid their debt',
      { expenses: [expense(ownerId, 100, 50)], payments: [payment(userId, ownerId, 50)] },
    ],
    [
      'was paid back',
      { expenses: [expense(userId, 100, 50)], payments: [payment(ownerId, userId, 50)] },
    ],
    [
      'is settled despite floating point drift',
      {
        expenses: [expense(ownerId, 1, 0.1), expense(ownerId, 1, 0.2)],
        payments: [payment(userId, ownerId, 0.3)],
      },
    ],
  ];

  it.each(clear)('removes a member who %s', async (_name, history) => {
    givenHistory(history);

    await removeMember(groupId, userId, ownerId);

    expect(prisma.groupMember.update).toHaveBeenCalled();
  });

  it.each(clear)('lets a member who %s leave', async (_name, history) => {
    givenHistory(history);

    await leaveGroup(groupId, userId);

    expect(prisma.groupMember.update).toHaveBeenCalled();
  });

  it('keeps blocking a debtor from leaving', async () => {
    givenHistory({ expenses: [expense(ownerId, 100, 50)] });

    await expect(leaveGroup(groupId, userId)).rejects.toMatchObject({
      code: 'CANNOT_LEAVE_WITH_DEBTS',
    });
  });
});

describe('debt check — only locked expenses count, as in balance.service.js', () => {
  const groupId = 'group-1';
  const ownerId = 'owner-1';
  const userId = 'u1';

  beforeEach(() => {
    const rows = [
      { isLocked: true, payerId: ownerId, amount: 50, splits: [{ userId, amount: 50 }] },
      // A PENDING/MISMATCH collective expense: paid by the debtor, no splits yet.
      { isLocked: false, payerId: userId, amount: 100, splits: [] },
    ];
    prisma.group.findUnique.mockResolvedValue({ id: groupId, ownerId });
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId, status: 'ACTIVE' });
    prisma.payment.count.mockResolvedValue(0);
    prisma.payment.findMany.mockResolvedValue([]);
    prisma.expense.findMany.mockImplementation(async ({ where }) =>
      rows.filter((r) => where.isLocked === undefined || r.isLocked === where.isLocked),
    );
  });

  it.each([
    ['removeMember', () => removeMember(groupId, userId, ownerId), 'CANNOT_REMOVE_WITH_DEBTS'],
    ['leaveGroup', () => leaveGroup(groupId, userId), 'CANNOT_LEAVE_WITH_DEBTS'],
  ])('an unlocked expense gives its payer no credit in %s', async (_name, act, code) => {
    await expect(act()).rejects.toMatchObject({ code });
    expect(prisma.groupMember.update).not.toHaveBeenCalled();
  });
});

describe('debt check — unfinished COLLECTIVE expenses', () => {
  const groupId = 'group-1';
  const ownerId = 'owner-1';
  const userId = 'u1';
  const collective = {
    groupId,
    splitType: 'COLLECTIVE',
    isLocked: false,
    deletedAt: null,
    participantIds: [ownerId, userId],
  };

  function given(row) {
    prisma.group.findUnique.mockResolvedValue({ id: groupId, ownerId });
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId, status: 'ACTIVE' });
    prisma.payment.count.mockResolvedValue(0);
    prisma.payment.findMany.mockResolvedValue([]);
    prisma.expense.findMany.mockResolvedValue([]);
    prisma.expense.count.mockImplementation(async ({ where }) =>
      row.groupId === where.groupId &&
      row.splitType === where.splitType &&
      row.isLocked === where.isLocked &&
      row.deletedAt === where.deletedAt &&
      row.participantIds.includes(where.participantIds.has)
        ? 1
        : 0,
    );
  }

  const exits = [
    ['removeMember', () => removeMember(groupId, userId, ownerId)],
    ['leaveGroup', () => leaveGroup(groupId, userId)],
  ];

  it.each(exits)('blocks %s for a participant of an unfinished one', async (_name, act) => {
    given(collective);

    await expect(act()).rejects.toMatchObject({
      code: 'PENDING_COLLECTIVE_EXPENSE',
      status: 400,
      message: expect.stringMatching(/completed or deleted/),
    });
    expect(prisma.groupMember.update).not.toHaveBeenCalled();
  });

  it.each(
    [
      ['it is completed', { isLocked: true }],
      ['it was deleted', { deletedAt: new Date() }],
      ['they are not a participant', { participantIds: [ownerId] }],
    ].flatMap(([why, change]) => exits.map(([name, act]) => [name, why, change, act])),
  )('allows %s when %s', async (_name, _why, change, act) => {
    given({ ...collective, ...change });

    await act();

    expect(prisma.groupMember.update).toHaveBeenCalled();
  });
});
