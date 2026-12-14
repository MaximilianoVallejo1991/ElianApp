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
import { inviteMember, addPlaceholder, renamePlaceholder, removeMember } from '../membership.service.js';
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

describe('addPlaceholder — nickName collision matrix (PR2, task 2.3/2.4)', () => {
  // ADR-1 scopes nickName uniqueness to credentialed rows only
  // (`@@unique([nickName], where: { email: { not: null } })`). Every row
  // addPlaceholder creates has `email: null`, so the partial index can
  // NEVER fire for it regardless of what nickName is chosen — there is no
  // scenario where addPlaceholder's own insert collides with anything.
  // design.md's test-seam row for addPlaceholder (`Must prove`, line 323)
  // confirms this: "nickName required and non-empty" is the ONLY
  // validation listed — no collision guard. The `findFirst` collision
  // check referenced for PR2 belongs to `renamePlaceholder` instead, per
  // ADR-7's guard table ("validated against credentialed rows"). These
  // tests prove the matrix holds for CREATION with zero blocking code,
  // consistent with ADR-1's whole premise (zero app-level validation
  // needed — ponytail: don't write a check the DB already makes
  // unnecessary).
  it('allows two placeholders to share the same nickName', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(1);
    prisma.user.create.mockResolvedValue({ id: 'placeholder-2', email: null, hashedPassword: null, nickName: 'Mamá' });
    prisma.groupMember.create.mockResolvedValue({ groupId, userId: 'placeholder-2', status: 'ACTIVE' });

    const result = await addPlaceholder(groupId, { nickName: 'Mamá' }, ownerId);

    expect(result).toMatchObject({ userId: 'placeholder-2', groupId, status: 'ACTIVE' });
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('allows a placeholder to share a nickName with a real (credentialed) account', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.count.mockResolvedValue(1);
    // A real account named "Carlos" already exists; addPlaceholder never
    // looks it up, so nothing can block the placeholder's creation.
    prisma.user.create.mockResolvedValue({ id: 'placeholder-3', email: null, hashedPassword: null, nickName: 'Carlos' });
    prisma.groupMember.create.mockResolvedValue({ groupId, userId: 'placeholder-3', status: 'ACTIVE' });

    const result = await addPlaceholder(groupId, { nickName: 'Carlos' }, ownerId);

    expect(result).toMatchObject({ userId: 'placeholder-3', groupId, status: 'ACTIVE' });
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  // "Two real accounts may not" (the third leg of the matrix) is enforced
  // by `register`'s own `findFirst({ nickName, email: { not: null } })`
  // guard — already proven in PR1 (task 1.11/1.12). addPlaceholder never
  // creates a credentialed row, so this leg never applies to it.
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

  it('rejects with NICKNAME_EXISTS when the new nickName already belongs to a credentialed account', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId: targetUserId, status: 'ACTIVE' });
    prisma.user.findUnique.mockResolvedValue(unclaimedPlaceholder());
    prisma.user.findFirst.mockResolvedValue({ id: 'other-user', email: 'bob@example.com', nickName: 'bob' });

    await expect(renamePlaceholder(groupId, targetUserId, 'bob', ownerId)).rejects.toMatchObject({
      code: 'NICKNAME_EXISTS',
      status: 400,
    });
    expect(prisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { nickName: 'bob', email: { not: null } } }),
    );
  });

  it('renames an unclaimed placeholder and may reuse a nickName another placeholder already holds', async () => {
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId: targetUserId, status: 'ACTIVE' });
    prisma.user.findUnique.mockResolvedValue(unclaimedPlaceholder());
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue({ id: targetUserId, email: null, nickName: 'Sofía' });

    const result = await renamePlaceholder(groupId, targetUserId, 'Sofía', ownerId);

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: targetUserId },
      data: { nickName: 'Sofía' },
    });
    expect(result).toMatchObject({ id: targetUserId, nickName: 'Sofía' });
  });
});

describe('removeMember on a placeholder — REMOVED, User row/history untouched (PR2, task 2.7/2.8, ADR-6, test-only)', () => {
  it('sets the membership to REMOVED and never touches the User row (removeMember reused verbatim)', async () => {
    const placeholderId = 'placeholder-1';
    prisma.group.findUnique.mockResolvedValue(ownedGroup());
    prisma.groupMember.findUnique.mockResolvedValue({ groupId, userId: placeholderId, status: 'ACTIVE' });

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
