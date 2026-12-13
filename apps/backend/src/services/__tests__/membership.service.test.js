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
import { inviteMember } from '../membership.service.js';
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
