import prisma from '../lib/prisma.js';
import { AppError } from '../utils/errors.js';
import { validateSplits } from '../schemas/expense.schemas.js';
import {
  calculateEqualSplits,
  calculatePercentageSplits,
  calculateCollectiveSplits,
  computeCollectiveStatus,
  assertSplitsSumToTotal,
} from '../utils/splits.js';
import { isGroupLocked } from './closure.service.js';

// ---------------------------------------------------------------------------
//  Expense Service
// ---------------------------------------------------------------------------
//  Domain logic for expense CRUD: create, list, get, update, delete.
//  Every function is an async named export matching the existing pattern.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
//  Internal helpers
// ---------------------------------------------------------------------------

/**
 * Verify that a group exists and the user is an ACTIVE member.
 *
 * @param {string} groupId
 * @param {string} userId
 * @returns {Promise<object>} the group record
 * @throws {AppError} NOT_FOUND | NOT_MEMBER
 */
async function requireActiveMember(groupId, userId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  const membership = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId } },
  });

  if (!membership || membership.status !== 'ACTIVE') {
    throw new AppError('NOT_MEMBER', 403, 'User is not an active member of this group');
  }

  return group;
}

/**
 * Fetch the userIds of every ACTIVE member of a group.
 *
 * Shared by `computeSplits` (both EQUAL's "no participantIds" fallback and
 * PERCENTAGE's participantIds membership check) and `updateExpense`'s
 * partial-update splits fallback, so there is exactly one query shape for
 * "who is currently an active member of this group" across the module.
 *
 * @param {string} groupId
 * @returns {Promise<string[]>}
 */
async function getActiveMemberIds(groupId) {
  const activeMembers = await prisma.groupMember.findMany({
    where: { groupId, status: 'ACTIVE' },
    select: { userId: true },
  });
  return activeMembers.map((m) => m.userId);
}

/**
 * Validate that every id in `userIds` is a currently active member of
 * `groupId`, throwing on the first offender (iteration order preserved —
 * ADR-18). No-ops on an empty/nullish list. `alreadyOnExpense` ids pass even if
 * they have left: leaving never changes an existing expense.
 *
 * Shared by `computeSplits`' EQUAL branch (only when `participantIds` is
 * non-empty) and its PERCENTAGE branch (unconditionally) — one validator, not a
 * copy per branch
 * (item 4).
 *
 * @param {string} groupId
 * @param {string[]} userIds
 * @throws {AppError} INVALID_PARTICIPANTS 400
 */
async function assertActiveMembers(groupId, userIds, alreadyOnExpense = []) {
  if (!userIds || userIds.length === 0) return;
  const allowed = new Set([...(await getActiveMemberIds(groupId)), ...alreadyOnExpense]);
  for (const userId of userIds) {
    if (!allowed.has(userId)) {
      throw new AppError('INVALID_PARTICIPANTS', 400, `User ${userId} is not an active group member`);
    }
  }
}

/**
 * Validate that `payerId` can be set as the payer of an expense.
 *
 * @param {string} groupId
 * @param {string} payerId
 * @throws {AppError} NOT_MEMBER 400 | MEMBER_FROZEN 403
 */
async function assertValidPayer(groupId, payerId) {
  const membership = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId: payerId } },
  });

  if (!membership || membership.status !== 'ACTIVE') {
    throw new AppError('NOT_MEMBER', 400, 'Payer must be an active group member');
  }

  if (membership.isFrozen) {
    throw new AppError(
      'MEMBER_FROZEN',
      403,
      'This member is frozen ❄️ and cannot create new expenses',
    );
  }
}

/**
 * A payer change moves money, so it is refused under the same conditions as
 * creating an expense: group permanently closed, or a STATIC period not open.
 *
 * @param {object} expense — persisted expense
 * @param {{ balanceMode: string }} group
 * @throws {AppError} GROUP_CLOSED 403 | PERIOD_FROZEN 409
 */
async function assertPayerCanChange(expense, group) {
  if (await isGroupLocked(expense.groupId)) {
    throw new AppError('GROUP_CLOSED', 403, 'Group is permanently closed');
  }

  if (group.balanceMode !== 'STATIC' || !expense.periodId) return;

  const period = await prisma.period.findUnique({ where: { id: expense.periodId } });
  if (['CLOSING', 'CLOSED', 'FINAL'].includes(period?.status)) {
    throw new AppError('PERIOD_FROZEN', 409, 'Cannot change the payer outside an open period');
  }
}

/**
 * Compute the split array based on expense amount, split type, and input splits.
 *
 * @param {number} totalAmount
 * @param {'EQUAL'|'PERCENTAGE'} splitType
 * @param {Array<{ userId: string, amount?: number, percentage?: number }>} splits
 * @param {string} groupId — needed to fetch active members for EQUAL splits
 * @param {string[]} [participantIds] — optional list of specific participant IDs
 * @param {string[]} [alreadyOnExpense] — participants of the expense being
 *   updated, accepted even if they have since left the group
 * @returns {Promise<Array<{ userId: string, amount: number, percentage?: number }>>}
 */
async function computeSplits(
  totalAmount,
  splitType,
  splits,
  groupId,
  participantIds,
  alreadyOnExpense,
) {
  validateSplits(totalAmount, splitType, splits);

  let calculatedSplits;

  if (splitType === 'EQUAL') {
    let memberIds;

    if (participantIds && participantIds.length > 0) {
      await assertActiveMembers(groupId, participantIds, alreadyOnExpense);
      // Use the provided participant IDs directly
      memberIds = participantIds;
    } else {
      // Fall back to fetching all active members
      memberIds = await getActiveMemberIds(groupId);
    }

    calculatedSplits = calculateEqualSplits(totalAmount, memberIds);
  } else if (splitType === 'PERCENTAGE') {
    let filteredSplits = splits;

    // If participantIds provided, filter splits to only those participants
    if (participantIds && participantIds.length > 0) {
      const participantSet = new Set(participantIds);
      filteredSplits = splits.filter((s) => participantSet.has(s.userId));
    }

    // Validate every remaining split's userId against active membership —
    // unconditionally, not just when participantIds was supplied, so a
    // request with explicit splits and no participantIds is still checked
    // (adjacent gap, item 4 fold-in).
    await assertActiveMembers(groupId, filteredSplits.map((s) => s.userId), alreadyOnExpense);

    calculatedSplits = calculatePercentageSplits(totalAmount, filteredSplits);
  } else {
    throw new AppError('INVALID_SPLITS', 400, 'Unknown split type');
  }

  // Defense-in-depth (ADR-6, now shared via ADR-12's assertSplitsSumToTotal):
  // whatever branch produced them, the computed splits MUST sum to the
  // expense amount — a REJECT, not a rescale, since `splits`/`participantIds`
  // are two sources of truth that can disagree and silently reinterpreting
  // how much each person owes is a money decision the server should not
  // make unilaterally.
  assertSplitsSumToTotal(calculatedSplits, totalAmount);

  return calculatedSplits;
}

// ---------------------------------------------------------------------------
//  Public API
// ---------------------------------------------------------------------------

/**
 * Create a new expense in a group.
 *
 * 1. Verifies the requesting user is an ACTIVE member.
 * 2. Verifies the payer is an ACTIVE member.
 * 3. For STATIC groups: checks group is not CLOSED, period is not CLOSING,
 *    and auto-links expense to current period.
 * 4. For DYNAMIC groups: works as before.
 * 5. Computes splits based on splitType.
 * 6. For COLLECTIVE: sets status=PENDING, isLocked=false, no splits generated.
 * 7. For non-COLLECTIVE: generates splits immediately, status=COMPLETED, isLocked=true.
 * 8. Persists Expense + ExpenseSplit records (non-COLLECTIVE only).
 *
 * @param {string} groupId
 * @param {{ amount: number, description: string, category: string, payerId: string, splitType: string, splits: Array, sharedCosts?: number, participantIds?: string[] }} data
 * @param {string} userId — the authenticated (creating) user
 * @returns {Promise<object>} created expense with splits, payer, and creator
 */
export async function createExpense(groupId, data, userId) {
  // 1. Verify requester is ACTIVE member
  const group = await requireActiveMember(groupId, userId);

  // 1b. Check group is not permanently closed
  if (await isGroupLocked(groupId)) {
    throw new AppError('GROUP_CLOSED', 403, 'Group is permanently closed');
  }

  // 2. Verify payer is an ACTIVE, not frozen member
  await assertValidPayer(groupId, data.payerId);

  // 3. For STATIC groups: period handling
  let periodId = null;
  if (group.balanceMode === 'STATIC') {
    const currentPeriod = await prisma.period.findFirst({
      where: { groupId, isCurrent: true },
    });

    if (!currentPeriod) {
      throw new AppError('NOT_FOUND', 400, 'No active period found for this group');
    }

    if (currentPeriod.status === 'CLOSING') {
      throw new AppError(
        'PERIOD_FROZEN',
        409,
        'Cannot create expense during closing period',
      );
    }

    if (currentPeriod.status === 'CLOSED' || currentPeriod.status === 'FINAL') {
      throw new AppError(
        'PERIOD_FROZEN',
        409,
        'Cannot create expense in a closed period',
      );
    }

    periodId = currentPeriod.id;
  }

  // 4. Handle COLLECTIVE vs non-COLLECTIVE
  if (data.splitType === 'COLLECTIVE') {
    // Validate participants are provided
    if (!data.participantIds || data.participantIds.length === 0) {
      throw new AppError('INVALID_PARTICIPANTS', 400, 'COLLECTIVE expenses require participantIds');
    }

    // Verify all participants are active members
    const participantMemberships = await prisma.groupMember.findMany({
      where: {
        groupId,
        userId: { in: data.participantIds },
        status: 'ACTIVE',
      },
    });

    if (participantMemberships.length !== data.participantIds.length) {
      throw new AppError('INVALID_PARTICIPANTS', 400, 'All participants must be active group members');
    }

    const items = data.items || [];

    // ADR-13: reject (not silently exclude) any item referencing a userId
    // outside participantIds. Both lists arrive in one request body here,
    // so nothing legitimate produces this mismatch — rejecting prevents the
    // permanently-unremovable orphan item (see item-reporting.service.js's
    // NOT_PARTICIPANT guard) from ever being created.
    const participantSet = new Set(data.participantIds);
    for (const item of items) {
      if (!participantSet.has(item.userId)) {
        throw new AppError(
          'INVALID_PARTICIPANTS',
          400,
          `User ${item.userId} is not a participant in this expense`,
        );
      }
    }

    // Create COLLECTIVE expense (and items if provided) atomically
    const expense = await prisma.$transaction(async (tx) => {
      const newExpense = await tx.expense.create({
        data: {
          groupId,
          payerId: data.payerId,
          createdById: userId,
          description: data.description,
          amount: data.amount,
          category: data.category,
          splitType: 'COLLECTIVE',
          status: 'PENDING',
          isLocked: false,
          sharedCosts: data.sharedCosts || 0,
          participantIds: data.participantIds,
          date: data.date ? new Date(data.date) : new Date(),
          periodId,
        },
      });

      // Create items if provided — inline recompute + split generation
      if (items.length > 0) {
        await tx.expenseItem.createMany({
          data: items.map((item) => ({
            expenseId: newExpense.id,
            userId: item.userId,
            amount: item.amount,
            description: item.description || 'mi gasto',
          })),
        });

        const itemsSum = items.reduce((sum, item) => sum + item.amount, 0);
        const sharedCosts = Number(data.sharedCosts) || 0;
        const total = Number(data.amount);
        const newStatus = computeCollectiveStatus(itemsSum, sharedCosts, total);

        if (newStatus === 'COMPLETED') {
          const splits = calculateCollectiveSplits(
            items.map((i) => ({ userId: i.userId, amount: i.amount })),
            sharedCosts,
            data.participantIds,
          );

          // Defense-in-depth (ADR-12), same guard as generateSplits and
          // computeSplits: reject, don't persist, if the generated splits
          // don't sum to the total. ADR-13's rejection above already makes
          // this unreachable for an orphan item specifically, but the guard
          // is shared across every split-generating path, not just that one.
          assertSplitsSumToTotal(splits, total);

          await tx.expenseSplit.deleteMany({ where: { expenseId: newExpense.id } });

          await tx.expenseSplit.createMany({
            data: splits.map((s) => ({
              expenseId: newExpense.id,
              userId: s.userId,
              amount: s.amount,
            })),
          });

          await tx.expense.update({
            where: { id: newExpense.id },
            data: { status: 'COMPLETED', isLocked: true },
          });
        } else {
          await tx.expense.update({
            where: { id: newExpense.id },
            data: { status: 'MISMATCH', isLocked: false },
          });
        }
      }

      // Return the full expense with all relations
      return tx.expense.findUnique({
        where: { id: newExpense.id },
        include: {
          splits: {
            include: {
              user: {
                select: { id: true, email: true, nickName: true },
              },
            },
          },
          payer: {
            select: { id: true, email: true, nickName: true },
          },
          createdBy: {
            select: { id: true, email: true, nickName: true },
          },
          items: {
            include: {
              user: {
                select: { id: true, email: true, nickName: true },
              },
            },
          },
        },
      });
    });

    return expense;
  }

  // Non-COLLECTIVE: compute splits normally
  const calculatedSplits = await computeSplits(
    data.amount,
    data.splitType,
    data.splits,
    groupId,
    data.participantIds,
  );

  // 5. Create expense with splits in a single Prisma call
  const expense = await prisma.expense.create({
    data: {
      groupId,
      payerId: data.payerId,
      createdById: userId,
      description: data.description,
      amount: data.amount,
      category: data.category,
      splitType: data.splitType,
      date: data.date ? new Date(data.date) : new Date(),
      status: 'COMPLETED',
      isLocked: true,
      periodId,
      splits: {
        create: calculatedSplits.map((s) => ({
          userId: s.userId,
          amount: s.amount,
          percentage: s.percentage ?? null,
        })),
      },
    },
    include: {
      splits: {
        include: {
          user: {
            select: { id: true, email: true, nickName: true },
          },
        },
      },
      payer: {
        select: { id: true, email: true, nickName: true },
      },
      createdBy: {
        select: { id: true, email: true, nickName: true },
      },
    },
  });

  return expense;
}

/**
 * List all expenses for a group, ordered by createdAt descending.
 *
 * Verifies the requesting user is an ACTIVE member of the group.
 *
 * For STATIC groups: defaults to current period only. Use ?periodId= to filter
 * by specific period, or ?includeHistory=true to list all periods.
 * For DYNAMIC groups: lists all expenses (no period filtering).
 *
 * When `limit` and `offset` are provided, returns a paginated response
 * with `{ data, total, hasMore }`. Otherwise returns the raw array
 * (backward-compatible).
 *
 * @param {string} groupId
 * @param {string} userId
 * @param {{ limit?: number, offset?: number, periodId?: string, includeHistory?: boolean }} [opts]
 * @returns {Promise<Array<object>|{ data: Array<object>, total: number, hasMore: boolean }>>}
 */
export async function listExpenses(groupId, userId, { limit, offset, periodId, includeHistory } = {}) {
  const group = await requireActiveMember(groupId, userId);

  // Build where clause for STATIC groups
  const whereClause = { groupId, deletedAt: null };

  if (group.balanceMode === 'STATIC' && !includeHistory) {
    // Default to current period for STATIC groups
    if (periodId) {
      whereClause.periodId = periodId;
    } else {
      const currentPeriod = await prisma.period.findFirst({
        where: { groupId, isCurrent: true },
        select: { id: true },
      });
      whereClause.periodId = currentPeriod?.id ?? 'none';
    }
  } else if (group.balanceMode === 'STATIC' && periodId) {
    whereClause.periodId = periodId;
  }

  const [total, expenses] = await Promise.all([
    prisma.expense.count({ where: whereClause }),
    prisma.expense.findMany({
      where: whereClause,
      include: {
        splits: {
          include: {
            user: {
              select: { id: true, email: true, nickName: true },
            },
          },
        },
        payer: {
          select: { id: true, email: true, nickName: true },
        },
        createdBy: {
          select: { id: true, email: true, nickName: true },
        },
        items: {
          include: {
            user: {
              select: { id: true, email: true, nickName: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      ...(limit !== undefined && { take: limit }),
      ...(offset !== undefined && { skip: offset }),
    }),
  ]);

  if (limit !== undefined || offset !== undefined) {
    const hasMore = (offset || 0) + expenses.length < total;
    return { data: expenses, total, hasMore };
  }

  return expenses;
}

/**
 * Get a single expense by ID with splits, payer, creator, and items (for COLLECTIVE) populated.
 *
 * Verifies the requesting user is an ACTIVE member of the expense's group.
 *
 * @param {string} expenseId
 * @param {string} userId
 * @returns {Promise<object>}
 * @throws {AppError} EXPENSE_NOT_FOUND | NOT_MEMBER
 */
export async function getExpense(expenseId, userId) {
  const expense = await prisma.expense.findUnique({
    where: { id: expenseId },
    include: {
      splits: {
        include: {
          user: {
            select: { id: true, email: true, nickName: true },
          },
        },
      },
      payer: {
        select: { id: true, email: true, nickName: true },
      },
      createdBy: {
        select: { id: true, email: true, nickName: true },
      },
      items: {
        include: {
          user: {
            select: { id: true, email: true, nickName: true },
          },
        },
      },
    },
  });

  if (!expense) {
    throw new AppError('EXPENSE_NOT_FOUND', 404, 'Expense not found');
  }

  if (expense.deletedAt !== null) {
    throw new AppError('EXPENSE_NOT_FOUND', 404, 'Expense not found');
  }

  // Verify membership in the expense's group
  await requireActiveMember(expense.groupId, userId);

  return expense;
}

/**
 * Whether an update body leaves the expense's split inputs as persisted, so the
 * split rows must not be recalculated. The edit form always sends all of them.
 *
 * @param {object} existing — persisted expense
 * @param {Array<{ userId: string, percentage: * }>} existingSplits
 * @param {object} data — update body
 * @returns {boolean}
 */
function keepsPersistedSplits(existing, existingSplits, data) {
  if (data.amount !== undefined && data.amount !== Number(existing.amount)) return false;
  if (data.splitType !== undefined && data.splitType !== existing.splitType) return false;

  const isCollective = existing.splitType === 'COLLECTIVE';
  const persistedIds = new Set(
    isCollective ? existing.participantIds : existingSplits.map((s) => s.userId),
  );
  const samePeople = (ids) =>
    !ids?.length || (ids.length === persistedIds.size && ids.every((id) => persistedIds.has(id)));

  if (!samePeople(data.participantIds)) return false;

  if (isCollective) {
    return data.sharedCosts === undefined || data.sharedCosts === Number(existing.sharedCosts);
  }

  if (existing.splitType !== 'PERCENTAGE' || !data.splits?.length) return true;

  const persisted = new Map(existingSplits.map((s) => [s.userId, Number(s.percentage)]));
  return (
    samePeople(data.splits.map((s) => s.userId)) &&
    data.splits.every((s) => s.percentage === persisted.get(s.userId))
  );
}

/**
 * Update an expense. Only the payer or creator can update.
 *
 * Splits are recalculated only if the amount, splitType, participants or
 * percentages differ from what is persisted; then ExpenseSplit records are
 * replaced (delete old + create new).
 *
 * @param {string} expenseId
 * @param {{ amount?: number, description?: string, category?: string, splitType?: string, splits?: Array }} data
 * @param {string} userId
 * @returns {Promise<object>} updated expense with splits
 * @throws {AppError} EXPENSE_NOT_FOUND | FORBIDDEN
 */
export async function updateExpense(expenseId, data, userId) {
  const existing = await prisma.expense.findUnique({
    where: { id: expenseId },
  });

  if (!existing) {
    throw new AppError('EXPENSE_NOT_FOUND', 404, 'Expense not found');
  }

  if (existing.deletedAt !== null) {
    throw new AppError('EXPENSE_NOT_FOUND', 404, 'Expense not found');
  }

  // Fetch group to check ownerId
  const group = await prisma.group.findUnique({
    where: { id: existing.groupId },
    select: { ownerId: true, balanceMode: true },
  });

  const isGroupOwner = group?.ownerId === userId;

  // Ownership: payer, creator, or group owner can update
  if (existing.payerId !== userId && existing.createdById !== userId && !isGroupOwner) {
    throw new AppError(
      'FORBIDDEN',
      403,
      'Only payer, creator, or group owner can edit this expense',
    );
  }

  // Only a new payer is validated: an old expense whose payer has since left or
  // been frozen must stay editable.
  if (data.payerId !== undefined && data.payerId !== existing.payerId) {
    await assertPayerCanChange(existing, group);
    await assertValidPayer(existing.groupId, data.payerId);
  }

  // Does this partial update need splits recalculated at all? Gate on EVERY
  // field that can change what a recompute would produce — not just
  // amount/splitType/splits. `participantIds` alone (no amount/splitType/
  // splits in the body) MUST also trigger recompute: EQUAL membership is
  // driven entirely by participantIds, so a participantIds-only PUT would
  // otherwise be silently dropped (second addendum, Bug 2).
  const touchesSplits =
    data.amount !== undefined ||
    data.splitType !== undefined ||
    data.splits !== undefined ||
    data.participantIds !== undefined;

  const staysCollective =
    existing.splitType === 'COLLECTIVE' && (data.splitType ?? 'COLLECTIVE') === 'COLLECTIVE';
  const existingSplits =
    touchesSplits && !staysCollective
      ? await prisma.expenseSplit.findMany({ where: { expenseId } })
      : [];

  const needsRecompute = touchesSplits && !keepsPersistedSplits(existing, existingSplits, data);

  let updatedExpense;

  if (needsRecompute) {
    // Determine the effective amount and splitType (use new or keep old)
    const effectiveAmount = data.amount ?? Number(existing.amount);
    const effectiveSplitType = data.splitType ?? existing.splitType;

    // `participantIds` drives EQUAL membership directly and scopes which
    // persisted splits are relevant when reconstructing PERCENTAGE
    // percentages. `splits` only matters for PERCENTAGE. Gate reconstruction
    // on each field independently — `data.splits === []` is a DEFINED
    // (non-undefined) empty array, not "omitted", and must NOT be treated as
    // "no splits provided" for the purpose of deciding whether to
    // reconstruct `effectiveParticipantIds` (second addendum, Bug 1: EQUAL
    // ignores `splits` content entirely, so gating reconstruction on
    // `splits` instead of `participantIds` let `PUT { splits: [] }` fall
    // through to computeSplits with participantIds=undefined, which
    // silently expands EQUAL to every active member).
    let effectiveParticipantIds = data.participantIds;
    let effectiveSplitsInput = data.splits;

    if (effectiveSplitType === 'COLLECTIVE') {
      // computeSplits has no COLLECTIVE branch — it always throws
      // INVALID_SPLITS regardless of `splits` content. COLLECTIVE expenses
      // are not recalculated through this fallback at all; they are edited
      // via item-reporting.service.js's reportItem/recomputeAndPersist
      // (items -> calculateCollectiveSplits) instead. Reconstructing
      // persisted splits here would be a wasted query, so skip it —
      // `computeSplits` will reject below exactly as before.
      effectiveSplitsInput = effectiveSplitsInput ?? [];
    } else {
      // EQUAL / PERCENTAGE

      // Treat an explicit EMPTY participantIds the same as "omitted" when
      // deciding whether to reconstruct membership. `computeSplits` itself
      // already treats `participantIds: []` as equivalent to not-provided
      // (falls back to every active member for EQUAL) — so
      // `PUT { participantIds: [] }` must trigger the SAME reconstruction
      // path as omitting the field entirely, or the empty array sails
      // through untouched and `computeSplits` silently reassigns the whole
      // expense to every active member instead of the original subset
      // (third addendum, Fix 1 — same bug class as the `splits: []` fix
      // above, for the `participantIds` field).
      const participantIdsNotProvided =
        !effectiveParticipantIds || effectiveParticipantIds.length === 0;

      // Splits-CONTENT reconstruction only matters for PERCENTAGE — EQUAL
      // ignores `splits` content entirely (neither `validateSplits` nor
      // `computeSplits`' EQUAL branch ever reads it).
      // Item 5: treat an explicit EMPTY splits array the same as omitted,
      // mirroring participantIdsNotProvided above — `PUT { amount, splits: [] }`
      // on a PERCENTAGE expense must reconstruct from persisted data, not
      // fail closed with INVALID_SPLITS.
      const needsSplitsReconstruction =
        effectiveSplitType !== 'EQUAL' && (!effectiveSplitsInput || effectiveSplitsInput.length === 0);

      // EQUAL always needs effectiveParticipantIds — it is EQUAL's only
      // source of membership. PERCENTAGE only needs it to SCOPE a
      // reconstructed `effectiveSplitsInput` (see below) — when the caller
      // supplies an explicit, fully-formed `splits` array, that array
      // already IS the new membership declaration; reconstructing a STALE
      // participant set from old persisted rows and using it to filter
      // those fresh, explicit splits would silently drop legitimate new
      // entries that happen not to overlap the old set. So for PERCENTAGE,
      // only reconstruct participantIds when splits are ALSO being
      // reconstructed (i.e. both omitted together).
      const needsParticipantReconstruction =
        participantIdsNotProvided &&
        (effectiveSplitType === 'EQUAL' || needsSplitsReconstruction);

      if (needsParticipantReconstruction) {
        // Preserve the ORIGINAL participants of this expense (e.g. 2 of 5
        // group members, or someone who has since left), instead of letting
        // computeSplits' EQUAL branch spread it across every CURRENT active
        // member when no participantIds is forwarded.
        effectiveParticipantIds = existingSplits.map((s) => s.userId);

        // computeSplits treats an EMPTY list as "every active member".
        if (effectiveSplitType === 'EQUAL' && effectiveParticipantIds.length === 0) {
          throw new AppError(
            'INVALID_PARTICIPANTS',
            400,
            'This expense has no participants to split among',
          );
        }
      }

      if (needsSplitsReconstruction) {
        // Only `percentage` is reused from the persisted split — `amount` is
        // always recomputed for the new total. Scoped to
        // effectiveParticipantIds so an explicit narrower list also narrows
        // the percentages; they then no longer sum to 100 and are rejected
        // rather than silently redistributed.
        const participantFilter = new Set(effectiveParticipantIds);
        effectiveSplitsInput = existingSplits
          .filter((s) => participantFilter.has(s.userId))
          .map((s) => ({
            userId: s.userId,
            percentage: s.percentage !== null ? Number(s.percentage) : undefined,
          }));
      }
    }

    const calculatedSplits = await computeSplits(
      effectiveAmount,
      effectiveSplitType,
      effectiveSplitsInput,
      existing.groupId,
      effectiveParticipantIds,
      [
        ...existingSplits.map((s) => s.userId),
        ...(existing.splitType === 'COLLECTIVE' ? existing.participantIds : []),
      ],
    );

    // Delete old splits and create new ones in a transaction
    updatedExpense = await prisma.$transaction(async (tx) => {
      await tx.expenseSplit.deleteMany({ where: { expenseId } });

      return tx.expense.update({
        where: { id: expenseId },
        data: {
          ...(data.payerId !== undefined && { payerId: data.payerId }),
          ...(data.amount !== undefined && { amount: data.amount }),
          ...(data.description !== undefined && { description: data.description }),
          ...(data.category !== undefined && { category: data.category }),
          ...(data.splitType !== undefined && { splitType: data.splitType }),
          ...(data.date !== undefined && { date: new Date(data.date) }),
          splits: {
            create: calculatedSplits.map((s) => ({
              userId: s.userId,
              amount: s.amount,
              percentage: s.percentage ?? null,
            })),
          },
        },
        include: {
          splits: {
            include: {
              user: {
                select: { id: true, email: true, nickName: true },
              },
            },
          },
          payer: {
            select: { id: true, email: true, nickName: true },
          },
          createdBy: {
            select: { id: true, email: true, nickName: true },
          },
        },
      });
    });
  } else {
    // No split changes — just update metadata
    updatedExpense = await prisma.expense.update({
      where: { id: expenseId },
      data: {
        ...(data.payerId !== undefined && { payerId: data.payerId }),
        ...(data.amount !== undefined && { amount: data.amount }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.category !== undefined && { category: data.category }),
        ...(data.date !== undefined && { date: new Date(data.date) }),
      },
      include: {
        splits: {
          include: {
            user: {
              select: { id: true, email: true, nickName: true },
            },
          },
        },
        payer: {
          select: { id: true, email: true, nickName: true },
        },
        createdBy: {
          select: { id: true, email: true, nickName: true },
        },
      },
    });
  }

  return updatedExpense;
}

/**
 * Delete an expense (soft delete). Only the payer or creator can delete.
 *
 * Sets deletedAt to mark the expense as removed without losing data.
 * Prisma onDelete: Cascade on ExpenseSplit and ExpenseItem is preserved
 * because the Expense record is not actually removed.
 *
 * @param {string} expenseId
 * @param {string} userId
 * @throws {AppError} EXPENSE_NOT_FOUND | FORBIDDEN
 */
export async function deleteExpense(expenseId, userId) {
  const expense = await prisma.expense.findUnique({
    where: { id: expenseId },
  });

  if (!expense) {
    throw new AppError('EXPENSE_NOT_FOUND', 404, 'Expense not found');
  }

  // Fetch group to check ownerId
  const group = await prisma.group.findUnique({
    where: { id: expense.groupId },
    select: { ownerId: true },
  });

  // Ownership: creator or group owner can delete
  const isCreator = expense.createdById === userId;
  const isGroupOwner = group?.ownerId === userId;

  if (!isCreator && !isGroupOwner) {
    throw new AppError(
      'FORBIDDEN',
      403,
      'Only creator or group owner can delete this expense',
    );
  }

  await prisma.expense.update({
    where: { id: expenseId },
    data: { deletedAt: new Date() },
  });
}

/**
 * Unlock a COMPLETED COLLECTIVE expense for further item edits.
 * Only the creator can unlock.
 *
 * Resets status to PENDING, isLocked to false, and deletes existing splits
 * so participants can report new items.
 *
 * @param {string} expenseId
 * @param {string} userId
 * @returns {Promise<object>} updated expense
 * @throws {AppError} EXPENSE_NOT_FOUND | FORBIDDEN | INVALID_OPERATION
 */
export async function unlockExpense(expenseId, userId) {
  const expense = await prisma.expense.findUnique({
    where: { id: expenseId },
  });

  if (!expense) {
    throw new AppError('EXPENSE_NOT_FOUND', 404, 'Expense not found');
  }

  if (expense.deletedAt !== null) {
    throw new AppError('EXPENSE_NOT_FOUND', 404, 'Expense not found');
  }

  if (expense.splitType !== 'COLLECTIVE') {
    throw new AppError('INVALID_OPERATION', 400, 'Only COLLECTIVE expenses can be unlocked');
  }

  // Only creator can unlock
  if (expense.createdById !== userId) {
    throw new AppError('FORBIDDEN', 403, 'Only the creator can unlock this expense');
  }

  if (expense.status !== 'COMPLETED') {
    throw new AppError('INVALID_OPERATION', 400, 'Only COMPLETED expenses can be unlocked');
  }

  // Reset status, unlock, and delete splits in a transaction
  const updatedExpense = await prisma.$transaction(async (tx) => {
    await tx.expenseSplit.deleteMany({ where: { expenseId } });

    return tx.expense.update({
      where: { id: expenseId },
      data: {
        status: 'PENDING',
        isLocked: false,
      },
      include: {
        splits: {
          include: {
            user: {
              select: { id: true, email: true, nickName: true },
            },
          },
        },
        payer: {
          select: { id: true, email: true, nickName: true },
        },
        createdBy: {
          select: { id: true, email: true, nickName: true },
        },
        items: {
          include: {
            user: {
              select: { id: true, email: true, nickName: true },
            },
          },
        },
      },
    });
  });

  return updatedExpense;
}
