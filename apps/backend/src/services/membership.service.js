import prisma from '../lib/prisma.js';
import { AppError } from '../utils/errors.js';

const MAX_GROUP_MEMBERS = 10;

/**
 * Count active + pending memberships in a group.
 * Used to enforce the maximum member limit.
 *
 * @param {string} groupId
 * @returns {Promise<number>}
 */
async function countCurrentMembers(groupId) {
  return prisma.groupMember.count({
    where: {
      groupId,
      status: { in: ['ACTIVE', 'PENDING'] },
    },
  });
}

/**
 * Check whether a display name is already in use by another current member
 * of ONE group. This is the product-level display-name-uniqueness rule
 * (PR2 review addendum): two active members sharing a name are
 * indistinguishable in the expense payer picker and balance views, so
 * within a single group a display name MUST be unique across ALL current
 * members — credentialed and placeholder alike — not just placeholders.
 *
 * Status set MUST match `countCurrentMembers` exactly (ACTIVE + PENDING):
 * a PENDING invitee already holds a seat and will collide with the same
 * confusion once accepted, so "counts toward the cap" and "blocks a
 * duplicate name" stay consistent by construction.
 *
 * Scoped to a single `groupId` by design — this is NOT a global lookup.
 * The SAME display name may still repeat ACROSS different groups (e.g.
 * "Mamá" in two separate groups); that cross-group repetition is the
 * entire reason the partial unique index exists (design.md ADR-1). This
 * check must never regress that.
 *
 * @param {string} groupId
 * @param {string} nickName
 * @param {string} [excludeUserId] — exclude this member from the check so
 *   renaming a member to its own current name never self-collides
 * @param {object} [client] — Prisma client to query with; defaults to the
 *   module-level `prisma`. Pass a `tx` to re-check inside a transaction
 *   (see `consumeClaimToken`, invite.service.js) — backwards-compatible
 *   extension, existing call sites below are unaffected.
 * @returns {Promise<boolean>} true if another current member already uses this name
 *
 * Exported (PR3, placeholder-members) so `invite.service.js`'s
 * `consumeClaimToken` can reuse the SAME within-group check: claiming sets
 * a `nickName`, which is a THIRD door into the same collision this
 * function already guards for `addPlaceholder`/`renamePlaceholder`. The
 * claimer's own id is passed as `excludeUserId` there too, for the same
 * self-exclusion reason.
 */
export async function isNicknameTakenInGroup(groupId, nickName, excludeUserId, client = prisma) {
  const existing = await client.groupMember.findFirst({
    where: {
      groupId,
      status: { in: ['ACTIVE', 'PENDING'] },
      ...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
      user: { nickName },
    },
  });

  return !!existing;
}

// ---------------------------------------------------------------------------
//  Membership Service
// ---------------------------------------------------------------------------
//  Domain logic for group membership lifecycle: invite, accept, reject,
//  remove, and leave. Every function is an async named export.
// ---------------------------------------------------------------------------

/**
 * Invite a user to a group. Only the group owner can invite.
 *
 * Finds the target user by email OR nickName, checks they are not already
 * a member, and creates a PENDING membership record.
 *
 * If a REMOVED membership already exists for this user, it is reactivated
 * by updating the status back to PENDING (re-invite).
 *
 * @param {string} groupId
 * @param {{ email?: string, nickName?: string }} target — either email or nickName
 * @param {string} inviterId — the requesting (owner) user
 * @returns {Promise<{ userId: string, groupId: string, status: string }>}
 * @throws {AppError} NOT_FOUND | FORBIDDEN | USER_NOT_FOUND | ALREADY_MEMBER
 */
export async function inviteMember(groupId, target, inviterId) {
  // -- Ownership check -------------------------------------------------------
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId !== inviterId) {
    throw new AppError('FORBIDDEN', 403, 'Only owner can invite members');
  }

  // -- Check member limit ---------------------------------------------------
  const currentCount = await countCurrentMembers(groupId);
  if (currentCount >= MAX_GROUP_MEMBERS) {
    throw new AppError(
      'GROUP_FULL',
      400,
      `Group already has ${MAX_GROUP_MEMBERS} members. Remove a member before inviting new ones.`,
    );
  }

  // -- Find target user -------------------------------------------------------
  // nickName lookup uses `findFirst` + explicit `email: { not: null }`
  // (not `findUnique`): this is an AUTHORIZATION path (it resolves WHO
  // gets invited), so it must never resolve an unclaimed placeholder
  // (design.md ADR-1) — a placeholder has no email/password and could
  // never accept the invite. Email lookup is untouched: email stays a
  // plain, global unique column.
  const targetUser = target.email
    ? await prisma.user.findUnique({ where: { email: target.email } })
    : await prisma.user.findFirst({ where: { nickName: target.nickName, email: { not: null } } });

  if (!targetUser) {
    throw new AppError('USER_NOT_FOUND', 404, 'User not found');
  }

  // -- Check existing membership ----------------------------------------------
  const existing = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: {
        groupId,
        userId: targetUser.id,
      },
    },
  });

  if (existing) {
    if (existing.status === 'ACTIVE' || existing.status === 'PENDING') {
      throw new AppError('ALREADY_MEMBER', 400, 'User is already a member');
    }

    // REMOVED status — re-invite by resetting to PENDING
    const reactivated = await prisma.groupMember.update({
      where: {
        groupId_userId: {
          groupId,
          userId: targetUser.id,
        },
      },
      data: {
        status: 'PENDING',
        joinedAt: null,
      },
    });

    return {
      userId: reactivated.userId,
      groupId: reactivated.groupId,
      status: reactivated.status,
    };
  }

  // -- Create pending membership ----------------------------------------------
  const membership = await prisma.groupMember.create({
    data: {
      groupId,
      userId: targetUser.id,
      status: 'PENDING',
    },
  });

  return {
    userId: membership.userId,
    groupId: membership.groupId,
    status: membership.status,
  };
}

/**
 * Add a placeholder member — a credential-less `User` row (`email: null`,
 * `hashedPassword: null`) directly ACTIVE in the group. Only the group
 * owner may add a placeholder; a credential-less row can never accept an
 * invite, so there is no PENDING step to wait in (group-membership spec).
 *
 * Placeholders count toward `MAX_GROUP_MEMBERS` by reusing
 * `countCurrentMembers` unchanged (design.md ADR-5) — they consume an
 * identical split/balance/settlement slot, so no new filter is added.
 *
 * nickName uniqueness at the DATABASE level is deliberately NOT checked
 * via the partial unique index: `nickName`'s unique index is scoped to
 * credentialed rows only (`email IS NOT NULL`, ADR-1), and every row this
 * function creates has `email: null`, so that index can never fire for it.
 * That is correct and must not be re-litigated — it is what allows the
 * SAME name to repeat across DIFFERENT groups.
 *
 * However, within ONE group a duplicate display name is a real usability
 * bug (two active members both called "Carlos" are indistinguishable in
 * the expense payer picker and balance views), so `isNicknameTakenInGroup`
 * enforces uniqueness scoped to this single group, across ALL current
 * members — credentialed and placeholder alike (PR2 review addendum).
 *
 * @param {string} groupId
 * @param {{ nickName: string }} data
 * @param {string} ownerId — the requesting (owner) user
 * @returns {Promise<{ userId: string, groupId: string, status: string }>}
 * @throws {AppError} NOT_FOUND | FORBIDDEN | VALIDATION_ERROR | GROUP_FULL | NICKNAME_EXISTS
 */
export async function addPlaceholder(groupId, { nickName }, ownerId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId !== ownerId) {
    throw new AppError('FORBIDDEN', 403, 'Only owner can add a placeholder member');
  }

  if (!nickName || !nickName.trim()) {
    throw new AppError('VALIDATION_ERROR', 400, 'Nickname is required');
  }

  const currentCount = await countCurrentMembers(groupId);
  if (currentCount >= MAX_GROUP_MEMBERS) {
    throw new AppError(
      'GROUP_FULL',
      400,
      `Group already has ${MAX_GROUP_MEMBERS} members. Remove a member before adding new ones.`,
    );
  }

  if (await isNicknameTakenInGroup(groupId, nickName)) {
    throw new AppError('NICKNAME_EXISTS', 400, 'A member with this name already exists in this group');
  }

  const membership = await prisma.$transaction(async (tx) => {
    const placeholder = await tx.user.create({
      data: { nickName, email: null, hashedPassword: null },
    });

    return tx.groupMember.create({
      data: {
        groupId,
        userId: placeholder.id,
        status: 'ACTIVE',
        joinedAt: new Date(),
      },
    });
  });

  return {
    userId: membership.userId,
    groupId: membership.groupId,
    status: membership.status,
  };
}

/**
 * Rename a placeholder member's display name. Only the group owner may
 * rename, only within THAT group (`targetUserId` is untrusted URL input —
 * the membership lookup IS the authorization boundary, design.md Open
 * Question 3), and only while the row is still uncredentialed. Rename is
 * locked at claim (ADR-7): once a human owns the row, the owner loses
 * rename rights.
 *
 * Unlike `addPlaceholder`'s DB-level nickName index, the new nickName
 * here IS validated — scoped to this one group, across ALL current
 * members (credentialed and placeholder alike, PR2 review addendum via
 * `isNicknameTakenInGroup`) — so the owner cannot deliberately reassign a
 * placeholder's name to collide with another member already visible in
 * the same group (ADR-7's original intent, now widened from
 * "credentialed rows only" to match the within-group uniqueness rule).
 *
 * @param {string} groupId
 * @param {string} targetUserId — the placeholder being renamed
 * @param {string} nickName — new display name
 * @param {string} requesterId — must be the group owner
 * @returns {Promise<{ id: string, email: string|null, nickName: string }>}
 * @throws {AppError} NOT_FOUND | FORBIDDEN | VALIDATION_ERROR | NICKNAME_EXISTS
 */
export async function renamePlaceholder(groupId, targetUserId, nickName, requesterId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId !== requesterId) {
    throw new AppError('FORBIDDEN', 403, 'Only owner can rename a placeholder member');
  }

  if (!nickName || !nickName.trim()) {
    throw new AppError('VALIDATION_ERROR', 400, 'Nickname is required');
  }

  // Authorization boundary: targetUserId is untrusted URL input. Without
  // scoping the lookup to THIS group, an owner could rename any
  // placeholder in the database.
  const membership = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId: targetUserId } },
  });

  if (!membership) {
    throw new AppError('NOT_FOUND', 404, 'Member not found in group');
  }

  const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });

  if (!targetUser) {
    throw new AppError('NOT_FOUND', 404, 'Member not found');
  }

  // The identity line (ADR-7): once a row has an email or a password,
  // the human owns their own name and the owner loses rename rights.
  if (targetUser.email || targetUser.hashedPassword) {
    throw new AppError('FORBIDDEN', 403, 'Cannot rename a member who has already claimed their account');
  }

  if (await isNicknameTakenInGroup(groupId, nickName, targetUserId)) {
    throw new AppError('NICKNAME_EXISTS', 400, 'A member with this name already exists in this group');
  }

  const updated = await prisma.user.update({
    where: { id: targetUserId },
    data: { nickName },
  });

  return { id: updated.id, email: updated.email, nickName: updated.nickName };
}

/**
 * Accept a pending invitation. Sets status to ACTIVE and records joinedAt.
 *
 * @param {string} groupId
 * @param {string} userId — the accepting user
 * @returns {Promise<{ userId: string, groupId: string, status: string, joinedAt: Date }>}
 * @throws {AppError} NOT_FOUND — group not found or no pending invitation
 */
export async function acceptInvitation(groupId, userId) {
  // Verify the group exists
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  // Find the pending membership
  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: { groupId, userId },
    },
  });

  if (!membership || membership.status !== 'PENDING') {
    throw new AppError('NOT_FOUND', 404, 'No pending invitation found');
  }

  const updated = await prisma.groupMember.update({
    where: {
      groupId_userId: { groupId, userId },
    },
    data: {
      status: 'ACTIVE',
      joinedAt: new Date(),
    },
  });

  return {
    userId: updated.userId,
    groupId: updated.groupId,
    status: updated.status,
    joinedAt: updated.joinedAt,
  };
}

/**
 * Reject a pending invitation. Deletes the membership record entirely.
 *
 * @param {string} groupId
 * @param {string} userId — the rejecting user
 * @throws {AppError} NOT_FOUND — group not found or no pending invitation
 */
export async function rejectInvitation(groupId, userId) {
  // Verify the group exists
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: { groupId, userId },
    },
  });

  if (!membership || membership.status !== 'PENDING') {
    throw new AppError('NOT_FOUND', 404, 'No pending invitation found');
  }

  await prisma.groupMember.delete({
    where: {
      groupId_userId: { groupId, userId },
    },
  });
}

/**
 * Why a member cannot exit a group yet, shared by removeMember and leaveGroup.
 *
 * @param {string} groupId
 * @param {string} userId
 * @returns {Promise<'PENDING_PAYMENTS'|'PENDING_COLLECTIVE'|'NEGATIVE_BALANCE'|null>}
 */
async function findOutstandingDebt(groupId, userId) {
  // 1. PENDING payments the member has sent (unresolved payments)
  const pendingSent = await prisma.payment.count({
    where: { groupId, fromUserId: userId, status: 'PENDING', deletedAt: null },
  });

  if (pendingSent > 0) return 'PENDING_PAYMENTS';

  // Completing an unfinished (PENDING/MISMATCH) collective expense would give
  // its participants debt after they are gone.
  const unfinishedCollective = await prisma.expense.count({
    where: {
      groupId,
      splitType: 'COLLECTIVE',
      isLocked: false,
      deletedAt: null,
      participantIds: { has: userId },
    },
  });

  if (unfinishedCollective > 0) return 'PENDING_COLLECTIVE';

  // 2. Net balance — negative means the member owes money
  // Same formula as balance.service.js
  const expenses = await prisma.expense.findMany({
    where: { groupId, isLocked: true, deletedAt: null },
    select: { payerId: true, amount: true, splits: { select: { userId: true, amount: true } } },
  });

  const payments = await prisma.payment.findMany({
    where: { groupId, deletedAt: null, status: 'ACCEPTED' },
    select: { fromUserId: true, toUserId: true, amount: true },
  });

  let netBalance = 0;

  for (const expense of expenses) {
    if (expense.payerId === userId) {
      netBalance += Number(expense.amount);
    }
    for (const split of expense.splits) {
      if (split.userId === userId) {
        netBalance -= Number(split.amount);
      }
    }
  }

  for (const payment of payments) {
    if (payment.fromUserId === userId) {
      netBalance += Number(payment.amount);
    }
    if (payment.toUserId === userId) {
      netBalance -= Number(payment.amount);
    }
  }

  // Rounded to cents so float drift does not read as debt.
  return Math.round(netBalance * 100) < 0 ? 'NEGATIVE_BALANCE' : null;
}

/**
 * Remove a member (soft-delete: sets status to REMOVED).
 * Only the group owner can remove members. The owner cannot remove themselves.
 *
 * @param {string} groupId
 * @param {string} targetUserId — the member being removed
 * @param {string} requesterId — the user requesting the removal (must be owner)
 * @throws {AppError} NOT_FOUND | FORBIDDEN | CANNOT_REMOVE_OWNER | CANNOT_REMOVE_WITH_DEBTS |
 *   PENDING_COLLECTIVE_EXPENSE
 */
export async function removeMember(groupId, targetUserId, requesterId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId !== requesterId) {
    throw new AppError('FORBIDDEN', 403, 'Only owner can remove members');
  }

  if (targetUserId === group.ownerId) {
    throw new AppError(
      'CANNOT_REMOVE_OWNER',
      400,
      'Owner cannot remove themselves; transfer ownership or delete group',
    );
  }

  // Verify the target is actually a member (not just garbage userId)
  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: { groupId, userId: targetUserId },
    },
  });

  if (!membership) {
    throw new AppError('NOT_FOUND', 404, 'Member not found in group');
  }

  const debt = await findOutstandingDebt(groupId, targetUserId);

  if (debt === 'PENDING_COLLECTIVE') {
    throw new AppError(
      'PENDING_COLLECTIVE_EXPENSE',
      400,
      'Member is part of a pending collective expense; it must be completed or deleted first',
    );
  }

  if (debt) {
    throw new AppError(
      'CANNOT_REMOVE_WITH_DEBTS',
      400,
      'Cannot remove a member with pending debts or payments; settle first',
    );
  }

  await prisma.groupMember.update({
    where: {
      groupId_userId: { groupId, userId: targetUserId },
    },
    data: {
      status: 'REMOVED',
    },
  });
}

/**
 * Leave a group. Soft-deletes the membership (sets status to REMOVED).
 * Owners cannot leave — they must transfer ownership or delete the group.
 * Members with a negative net balance cannot leave until debts are settled.
 *
 * @param {string} groupId
 * @param {string} userId — the user leaving
 * @throws {AppError} NOT_FOUND | CANNOT_LEAVE_AS_OWNER | CANNOT_LEAVE_WITH_DEBTS |
 *   PENDING_COLLECTIVE_EXPENSE
 */
export async function leaveGroup(groupId, userId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId === userId) {
    throw new AppError(
      'CANNOT_LEAVE_AS_OWNER',
      400,
      'Owner cannot leave; transfer ownership or delete group',
    );
  }

  // Verify membership exists and is ACTIVE
  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: { groupId, userId },
    },
  });

  if (!membership) {
    throw new AppError('NOT_FOUND', 404, 'You are not a member of this group');
  }

  if (membership.status !== 'ACTIVE') {
    throw new AppError('NOT_FOUND', 404, 'You are not an active member of this group');
  }

  const debt = await findOutstandingDebt(groupId, userId);

  if (debt === 'PENDING_COLLECTIVE') {
    throw new AppError(
      'PENDING_COLLECTIVE_EXPENSE',
      400,
      'You are part of a pending collective expense; it must be completed or deleted first',
    );
  }

  if (debt) {
    throw new AppError(
      'CANNOT_LEAVE_WITH_DEBTS',
      400,
      debt === 'PENDING_PAYMENTS'
        ? 'Cannot leave group with pending payments; wait for creditor acceptance or delete them'
        : 'Cannot leave group with pending debts; settle first',
    );
  }

  // Soft delete: set status to REMOVED instead of hard-deleting
  await prisma.groupMember.update({
    where: {
      groupId_userId: { groupId, userId },
    },
    data: {
      status: 'REMOVED',
    },
  });
}

/**
 * Freeze a member. Frozen members cannot create new expenses
 * but can still participate in expenses created by others and
 * can register payments to settle debts.
 * Only the group owner can freeze/unfreeze members.
 *
 * @param {string} groupId
 * @param {string} targetUserId — the member being frozen
 * @param {string} requesterId — the user requesting (must be owner)
 * @throws {AppError} NOT_FOUND | FORBIDDEN | CANNOT_FREEZE_SELF
 */
export async function freezeMember(groupId, targetUserId, requesterId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId !== requesterId) {
    throw new AppError('FORBIDDEN', 403, 'Only owner can freeze members');
  }

  if (targetUserId === group.ownerId) {
    throw new AppError(
      'CANNOT_FREEZE_SELF',
      400,
      'Owner cannot freeze themselves',
    );
  }

  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: { groupId, userId: targetUserId },
    },
  });

  if (!membership) {
    throw new AppError('NOT_FOUND', 404, 'Member not found in group');
  }

  if (membership.status !== 'ACTIVE') {
    throw new AppError('INVALID_OPERATION', 400, 'Only active members can be frozen');
  }

  return prisma.groupMember.update({
    where: {
      groupId_userId: { groupId, userId: targetUserId },
    },
    data: { isFrozen: true },
    include: {
      user: { select: { id: true, email: true, nickName: true } },
    },
  });
}

/**
 * Unfreeze a member. Only the group owner can unfreeze.
 *
 * @param {string} groupId
 * @param {string} targetUserId — the member being unfrozen
 * @param {string} requesterId — the user requesting (must be owner)
 * @throws {AppError} NOT_FOUND | FORBIDDEN
 */
export async function unfreezeMember(groupId, targetUserId, requesterId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId !== requesterId) {
    throw new AppError('FORBIDDEN', 403, 'Only owner can unfreeze members');
  }

  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: { groupId, userId: targetUserId },
    },
  });

  if (!membership) {
    throw new AppError('NOT_FOUND', 404, 'Member not found in group');
  }

  return prisma.groupMember.update({
    where: {
      groupId_userId: { groupId, userId: targetUserId },
    },
    data: { isFrozen: false },
    include: {
      user: { select: { id: true, email: true, nickName: true } },
    },
  });
}

/**
 * Get all ACTIVE members of a group.
 *
 * @param {string} groupId
 * @returns {Promise<Array<{ userId: string, groupId: string, status: string, joinedAt: Date, user: object }>>}
 * @throws {AppError} NOT_FOUND
 */
export async function getGroupMembers(groupId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  const members = await prisma.groupMember.findMany({
    where: {
      groupId,
      status: 'ACTIVE',
    },
    include: {
      user: {
        select: { id: true, email: true, nickName: true },
      },
    },
    orderBy: { joinedAt: 'asc' },
  });

  return members.map((m) => ({
    userId: m.userId,
    groupId: m.groupId,
    status: m.status,
    isFrozen: m.isFrozen,
    joinedAt: m.joinedAt,
    user: m.user,
  }));

  return members;
}
