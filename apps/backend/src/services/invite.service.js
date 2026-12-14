import crypto from 'node:crypto';
import prisma from '../lib/prisma.js';
import { AppError } from '../utils/errors.js';
import { assertAtomicTransition } from '../utils/transitions.js';
import { hashPassword } from '../utils/password.js';
import { isNicknameTakenInGroup } from './membership.service.js';

const MAX_GROUP_MEMBERS = 10;

// ---------------------------------------------------------------------------
//  Invite Service
// ---------------------------------------------------------------------------
//  Domain logic for invitation links. Supports generating expiring invite
//  tokens (owner only) and validating consumed tokens during registration.
//
//  Also hosts the SEPARATE claim-token flow (design.md ADR-3):
//  `generateClaimLink` / `validateClaimToken` / `consumeClaimToken`. The
//  claim token is user-scoped and single-use, where the invite token above
//  is group-scoped and deliberately multi-use for 7 days. Do NOT merge
//  these two flows — see the claim functions' own cross-reference comments.
// ---------------------------------------------------------------------------

const INVITE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// CLAIM_EXPIRY_MS = 24h — a deliberate midpoint, not derived from any
// formula (design.md ADR-4): the password-reset window is 1h (too short
// for a link relayed over WhatsApp/email by someone else), the invite
// window is 7d (too long for a credential that grants identity takeover
// of a specific User row). Stated judgment call.
const CLAIM_EXPIRY_MS = 24 * 60 * 60 * 1000;

/**
 * Generate an invite link for a group.
 *
 * Verifies the requester is the group owner, creates a unique random token
 * stored on the group with a 7-day expiry, and returns the full invite URL.
 *
 * @param {string} groupId
 * @param {string} userId — the requesting user (must be owner)
 * @returns {Promise<{ url: string, token: string, expiresAt: Date }>}
 * @throws {AppError} NOT_FOUND | FORBIDDEN
 */
export async function generateInviteLink(groupId, userId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId !== userId) {
    throw new AppError('FORBIDDEN', 403, 'Only the group owner can generate invite links');
  }

  const token = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + INVITE_EXPIRY_MS);

  await prisma.group.update({
    where: { id: groupId },
    data: {
      inviteToken: token,
      inviteExpires: expiresAt,
    },
  });

  const baseUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

  return {
    url: `${baseUrl}/register?invite=${token}`,
    token,
    expiresAt,
  };
}

/**
 * Validate an invite token.
 *
 * Looks up the group by token, checks expiry, and returns group info
 * for the registration page to display.
 *
 * @param {string} token
 * @returns {Promise<{ groupId: string, groupName: string, currency: string }>}
 * @throws {AppError} INVALID_TOKEN | TOKEN_EXPIRED
 */
export async function validateInviteToken(token) {
  const group = await prisma.group.findUnique({
    where: { inviteToken: token },
    select: {
      id: true,
      name: true,
      currency: true,
      inviteToken: true,
      inviteExpires: true,
    },
  });

  if (!group || group.inviteToken !== token) {
    throw new AppError('INVALID_TOKEN', 404, 'Invalid or expired invite link');
  }

  if (group.inviteExpires && new Date() > group.inviteExpires) {
    throw new AppError('TOKEN_EXPIRED', 410, 'This invite link has expired');
  }

  return {
    groupId: group.id,
    groupName: group.name,
    currency: group.currency,
  };
}

/**
 * Consume an invite token during registration.
 *
 * Finds the group by token, validates it, creates a GroupMember record
 * with ACTIVE status for the new user, and clears the token from the group.
 *
 * @param {string} token
 * @param {string} userId — the newly registered user
 * @returns {Promise<{ groupId: string, groupName: string }>}
 * @throws {AppError} INVALID_TOKEN | TOKEN_EXPIRED | ALREADY_MEMBER
 */
export async function consumeInviteToken(token, userId) {
  const group = await prisma.group.findUnique({
    where: { inviteToken: token },
  });

  if (!group) {
    throw new AppError('INVALID_TOKEN', 404, 'Invalid or expired invite link');
  }

  if (group.inviteExpires && new Date() > group.inviteExpires) {
    throw new AppError('TOKEN_EXPIRED', 410, 'This invite link has expired');
  }

  // -- Check member limit ---------------------------------------------------
  const currentCount = await prisma.groupMember.count({
    where: {
      groupId: group.id,
      status: { in: ['ACTIVE', 'PENDING'] },
    },
  });
  if (currentCount >= MAX_GROUP_MEMBERS) {
    throw new AppError(
      'GROUP_FULL',
      400,
      `Group has reached the maximum of ${MAX_GROUP_MEMBERS} members.`,
    );
  }

  // Check if the user is already a member of this group
  const existing = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: {
        groupId: group.id,
        userId,
      },
    },
  });

  if (existing) {
    // If they were REMOVED, re-activate them
    if (existing.status === 'REMOVED') {
      await prisma.groupMember.update({
        where: {
          groupId_userId: { groupId: group.id, userId },
        },
        data: {
          status: 'ACTIVE',
          joinedAt: new Date(),
        },
      });
    } else {
      throw new AppError('ALREADY_MEMBER', 400, 'User is already a member of this group');
    }
  } else {
    // Create a new ACTIVE membership
    await prisma.groupMember.create({
      data: {
        groupId: group.id,
        userId,
        status: 'ACTIVE',
        joinedAt: new Date(),
      },
    });
  }

  // Token stays active for 7 days — multiple users can join with the same link
  // Cleanup of expired tokens happens on server startup
  // await prisma.group.update({
  //   where: { id: group.id },
  //   data: {
  //     inviteToken: null,
  //     inviteExpires: null,
  //   },
  // });

  return {
    groupId: group.id,
    groupName: group.name,
  };
}

/**
 * Remove expired invite tokens from all groups.
 *
 * Called automatically on server startup and can be triggered manually.
 * Clears both inviteToken and inviteExpires for any group whose
 * inviteExpires has passed.
 *
 * @returns {Promise<number>} number of tokens cleaned up
 */
export async function cleanupExpiredInviteTokens() {
  const result = await prisma.group.updateMany({
    where: {
      inviteExpires: { lt: new Date() },
    },
    data: {
      inviteToken: null,
      inviteExpires: null,
    },
  });
  return result.count;
}

// ---------------------------------------------------------------------------
//  Claim Flow (placeholder-members, design.md ADR-3/ADR-4)
// ---------------------------------------------------------------------------
//  SEPARATE from the invite flow above — NOT a third branch of
//  `consumeInviteToken`. Three hard incompatibilities: the invite token is
//  group-scoped and multi-use for 7 days, the claim token is user-scoped
//  and single-use; the invite flow MUST check the member cap, the claim
//  flow must not (for an ACTIVE member) / must (for a REMOVED one); the
//  invite token is keyed on `Group.inviteToken`, the claim token on
//  `User.claimToken`. Do not "DRY" these together.
// ---------------------------------------------------------------------------

/**
 * Generate a single-use claim link bound to one placeholder member.
 *
 * SHAPE copied from `generateInviteLink` above (owner check, random token,
 * expiry window). STORAGE copied from `generateResetToken`
 * (auth.service.js) instead: the raw token is returned to the caller
 * exactly once, and only a SHA-256 hash is persisted. The invite token
 * above is stored RAW — acceptable for a low-value, multi-use link, and
 * NOT acceptable for an identity-takeover-grade credential like this one.
 *
 * Authorization boundary (same reasoning as `renamePlaceholder`,
 * membership.service.js): `targetUserId` is untrusted URL input. Scoping
 * the lookup to a membership in THIS group prevents an owner from minting
 * a claim link for a user outside their own group.
 *
 * @param {string} groupId
 * @param {string} targetUserId — the placeholder being claimed
 * @param {string} requesterId — must be the group owner
 * @returns {Promise<{ url: string, token: string, expiresAt: Date }>}
 * @throws {AppError} NOT_FOUND | FORBIDDEN
 */
export async function generateClaimLink(groupId, targetUserId, requesterId) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });

  if (!group) {
    throw new AppError('NOT_FOUND', 404, 'Group not found');
  }

  if (group.ownerId !== requesterId) {
    throw new AppError('FORBIDDEN', 403, 'Only the group owner can generate claim links');
  }

  const membership = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId: targetUserId } },
  });

  if (!membership) {
    throw new AppError('NOT_FOUND', 404, 'Member not found in group');
  }

  // The identity line (same guard `renamePlaceholder` already has,
  // membership.service.js): once a row has an email or a password, it is
  // a real, credentialed account — not an unclaimed placeholder — and
  // must not get a claimToken/claimExpires written onto it.
  const targetUser = await prisma.user.findUnique({ where: { id: targetUserId } });

  if (targetUser.email || targetUser.hashedPassword) {
    throw new AppError(
      'NOT_A_PLACEHOLDER',
      400,
      'This member already has an account and does not need to be claimed',
    );
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + CLAIM_EXPIRY_MS);

  await prisma.user.update({
    where: { id: targetUserId },
    data: {
      claimToken: hashedToken,
      claimExpires: expiresAt,
    },
  });

  const baseUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

  return {
    url: `${baseUrl}/claim/${rawToken}`,
    token: rawToken,
    expiresAt,
  };
}

/**
 * Validate a claim token (public — no auth required).
 *
 * Hashes the submitted raw token, looks up the bound `User` row, and
 * checks expiry. Also resolves the placeholder's group so an
 * unauthenticated claim page (opened from a link relayed over
 * WhatsApp/email, with no session) can tell the claimer WHICH group they
 * are being asked to join — mirrors `validateInviteToken`'s
 * `{ groupId, groupName }` shape above, an already-accepted pattern for
 * exposing a group name to a token holder. Resolution goes through the
 * placeholder's own `GroupMember` row with the SAME lookup
 * `consumeClaimToken` uses (`groupMember.findFirst({ where: { userId } })`)
 * so the two functions always agree on which group a placeholder belongs
 * to.
 *
 * @param {string} token — the raw token from the claim link
 * @returns {Promise<{ userId: string, nickName: string, groupId: string|null, groupName: string|null }>}
 * @throws {AppError} INVALID_TOKEN | TOKEN_EXPIRED
 */
export async function validateClaimToken(token) {
  const hashedToken = crypto.createHash('sha256').update(token).digest('hex');

  const user = await prisma.user.findUnique({ where: { claimToken: hashedToken } });

  if (!user) {
    throw new AppError('INVALID_TOKEN', 404, 'Invalid or expired claim link');
  }

  if (user.claimExpires && new Date() > user.claimExpires) {
    throw new AppError('TOKEN_EXPIRED', 410, 'This claim link has expired');
  }

  const membership = await prisma.groupMember.findFirst({ where: { userId: user.id } });
  const group = membership ? await prisma.group.findUnique({ where: { id: membership.groupId } }) : null;

  return {
    userId: user.id,
    nickName: user.nickName,
    groupId: group ? group.id : null,
    groupName: group ? group.name : null,
  };
}

/**
 * Consume a claim token: set claimer-chosen credentials on the SAME
 * existing `User` row the token is bound to. No new `User` row is ever
 * created.
 *
 * `email`, `password`, AND `nickName` are ALL required (design.md ADR-4):
 * claiming moves the row INTO the credentialed-only partial unique index's
 * set (`nickName` unique WHERE `email IS NOT NULL`, ADR-1), so an
 * unvalidated carry-over nickName could raise a raw P2002 mid-claim.
 * Requiring it also means one path, with no keep-or-replace branch.
 *
 * Validates BOTH nickName collision doors BEFORE any write:
 *  1. GLOBAL, against the partial unique index's own set (credentialed
 *     rows only) — claiming is what makes this row enter that set. Backed
 *     by the DB's own partial unique index as a backstop.
 *  2. WITHIN-GROUP (PR2 review addendum, `isNicknameTakenInGroup`) — the
 *     claimer must not take a name already held by another active member
 *     of their own group. The claimer's own id is passed as
 *     `excludeUserId` so the placeholder never self-collides with the
 *     name it currently holds. Unlike door 1, there is NO DB constraint
 *     backing this one (no compound unique index on `(groupId,
 *     nickName)`), so it is re-checked a SECOND time with `tx` inside the
 *     transaction, immediately before the atomic write — narrowing, but
 *     not closing, the race window between two concurrent claims in the
 *     same group choosing the same name.
 *
 * Member cap (design.md ADR-5 consequence): SKIPPED for an ACTIVE member
 * (it already holds its seat — re-checking would wrongly reject the
 * group's own 10th member claiming); APPLIED only when reactivating a
 * REMOVED member, mirroring `consumeInviteToken`'s reactivate branch.
 *
 * Single-use (ADR-4): the write re-asserts `claimToken` + `email: null`
 * inside an `updateMany`'s `where` via `assertAtomicTransition` — the SAME
 * primitive `acceptPayment`/`rejectPayment` use (payment.service.js). A
 * second concurrent claim on the same token writes 0 rows and loses with
 * a clean 409 `ALREADY_CLAIMED`.
 *
 * @param {string} token — the raw token from the claim link
 * @param {{ email: string, password: string, nickName: string }} credentials
 * @returns {Promise<{ id: string, email: string, nickName: string }>}
 * @throws {AppError} INVALID_TOKEN | TOKEN_EXPIRED | EMAIL_EXISTS | NICKNAME_EXISTS | GROUP_FULL | ALREADY_CLAIMED
 */
export async function consumeClaimToken(token, { email, password, nickName }) {
  const hashedToken = crypto.createHash('sha256').update(token).digest('hex');

  const user = await prisma.user.findUnique({ where: { claimToken: hashedToken } });

  if (!user) {
    throw new AppError('INVALID_TOKEN', 404, 'Invalid or expired claim link');
  }

  if (user.claimExpires && new Date() > user.claimExpires) {
    throw new AppError('TOKEN_EXPIRED', 410, 'This claim link has expired');
  }

  // EMAIL_EXISTS: a human may already hold a real account under this
  // email — checked BEFORE any write, never surfaced as a raw P2002.
  const existingEmail = await prisma.user.findUnique({ where: { email } });
  if (existingEmail) {
    throw new AppError('EMAIL_EXISTS', 400, 'Email already registered');
  }

  // NICKNAME_EXISTS — door 1 (global, credentialed rows only).
  const existingCredentialedNick = await prisma.user.findFirst({
    where: { nickName, email: { not: null } },
  });
  if (existingCredentialedNick) {
    throw new AppError('NICKNAME_EXISTS', 400, 'Nickname already taken');
  }

  // The claimed placeholder's own group membership — needed for door 2
  // (within-group uniqueness) and for the cap check below. A placeholder
  // is created scoped to exactly one group (`addPlaceholder`), so a single
  // membership row is expected.
  const membership = await prisma.groupMember.findFirst({ where: { userId: user.id } });

  // NICKNAME_EXISTS — door 2 (within the claimer's own group). Self is
  // excluded so claiming under the placeholder's own current name never
  // self-collides.
  if (membership && (await isNicknameTakenInGroup(membership.groupId, nickName, user.id))) {
    throw new AppError('NICKNAME_EXISTS', 400, 'A member with this name already exists in this group');
  }

  const hashed = await hashPassword(password);

  const claimed = await prisma.$transaction(async (tx) => {
    // Re-check door 2 (within-group nickname) with `tx` immediately before
    // the atomic write. This is a plain read — unlike the write ordering
    // `assertAtomicTransition` MUST be first for (utils/transitions.js;
    // no WRITE may precede it), a `SELECT` takes no row lock under READ
    // COMMITTED, so it does not affect lock ordering and is safe to run
    // first here. It narrows the race window between the pre-check above
    // and this write, but does NOT close it: unlike the email and global
    // nickName doors, there is no DB constraint (no compound unique index
    // on `(groupId, nickName)`) backing this rule, so two concurrent
    // claims choosing the same in-group name can still both pass this
    // re-check and both commit. Documented limitation, not solved here.
    if (membership && (await isNicknameTakenInGroup(membership.groupId, nickName, user.id, tx))) {
      throw new AppError('NICKNAME_EXISTS', 400, 'A member with this name already exists in this group');
    }

    // `assertAtomicTransition` MUST be the FIRST WRITE statement of its
    // transaction (utils/transitions.js) — the single-use guard must win
    // before any other write is attempted. The REMOVED-reactivation block
    // below runs AFTER it; both still commit together in the same
    // transaction, so the final committed state is unchanged.
    await assertAtomicTransition(tx.user, {
      where: { id: user.id, claimToken: hashedToken, email: null },
      data: {
        email,
        nickName,
        hashedPassword: hashed,
        claimToken: null,
        claimExpires: null,
      },
      errorCode: 'ALREADY_CLAIMED',
      errorMessage: 'This claim link has already been used',
    });

    // ADR-5 consequence: skip the cap re-check for an ACTIVE member; apply
    // it only when reactivating a REMOVED one.
    if (membership && membership.status === 'REMOVED') {
      const currentCount = await tx.groupMember.count({
        where: { groupId: membership.groupId, status: { in: ['ACTIVE', 'PENDING'] } },
      });
      if (currentCount >= MAX_GROUP_MEMBERS) {
        throw new AppError(
          'GROUP_FULL',
          400,
          `Group has reached the maximum of ${MAX_GROUP_MEMBERS} members.`,
        );
      }
      await tx.groupMember.update({
        where: { groupId_userId: { groupId: membership.groupId, userId: user.id } },
        data: { status: 'ACTIVE', joinedAt: new Date() },
      });
    }

    return tx.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, nickName: true },
    });
  });

  return claimed;
}
