import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Payment service tests for the `placeholder-members` change (PR4,
 * design.md ADR-9). Covers the group-owner bypass on `acceptPayment`/
 * `rejectPayment`: the owner may accept or reject a PENDING payment on
 * behalf of ANY group member, always — not only credential-less
 * placeholders. This is a deliberate product decision (see spec.md's
 * `payment-acceptance` delta) and must not be narrowed to placeholders
 * only. `payment.group.ownerId` is already selected by both functions'
 * `include`, so the bypass costs zero new queries — only the existing
 * `payment.findUnique` mock needs an `ownerId` on its `group` relation.
 *
 * Concurrency coverage for the guarded write itself lives in
 * `payment-concurrency.test.js`; this file does not duplicate it.
 *
 * See `src/lib/__mocks__/prisma.js` for the shared mock shape.
 */
vi.mock('../../lib/prisma.js');

import prisma from '../../lib/prisma.js';
import { acceptPayment, rejectPayment } from '../payment.service.js';
import { AppError } from '../../utils/errors.js';

beforeEach(() => {
  vi.clearAllMocks();
});

const paymentId = 'payment-1';
const ownerId = 'owner-1';
const receiverId = 'user-2';
const otherId = 'user-3';

function pendingPaymentTo(toUserId) {
  return {
    id: paymentId,
    toUserId,
    status: 'PENDING',
    deletedAt: null,
    group: { id: 'group-1', ownerId, balanceMode: 'DYNAMIC', status: 'ACTIVE' },
  };
}

function acceptedResult() {
  return {
    id: paymentId,
    status: 'ACCEPTED',
    fromUser: { id: 'user-1', email: 'u1@test.dev', nickName: 'u1' },
    toUser: { id: receiverId, email: 'u2@test.dev', nickName: 'u2' },
  };
}

function rejectedResult() {
  return {
    id: paymentId,
    status: 'REJECTED',
    rejectionReason: null,
    fromUser: { id: 'user-1', email: 'u1@test.dev', nickName: 'u1' },
    toUser: { id: receiverId, email: 'u2@test.dev', nickName: 'u2' },
  };
}

describe('acceptPayment — owner bypass (ADR-9)', () => {
  it('owner accepts on behalf of a member who holds real credentials', async () => {
    prisma.payment.findUnique
      .mockResolvedValueOnce(pendingPaymentTo(receiverId))
      .mockResolvedValueOnce(acceptedResult());
    prisma.payment.updateMany.mockResolvedValue({ count: 1 });

    const result = await acceptPayment(paymentId, ownerId);

    expect(result).toMatchObject({ status: 'ACCEPTED' });
  });

  it('owner accepts on behalf of a credential-less placeholder receiver', async () => {
    const placeholderId = 'placeholder-1';
    prisma.payment.findUnique
      .mockResolvedValueOnce(pendingPaymentTo(placeholderId))
      .mockResolvedValueOnce(acceptedResult());
    prisma.payment.updateMany.mockResolvedValue({ count: 1 });

    const result = await acceptPayment(paymentId, ownerId);

    expect(result).toMatchObject({ status: 'ACCEPTED' });
  });

  it('a user who is neither the receiver nor the owner still gets 403', async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(pendingPaymentTo(receiverId));

    await expect(acceptPayment(paymentId, otherId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });

    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });
});

describe('rejectPayment — owner bypass (ADR-9)', () => {
  it('owner rejects on behalf of a member who holds real credentials', async () => {
    prisma.payment.findUnique
      .mockResolvedValueOnce(pendingPaymentTo(receiverId))
      .mockResolvedValueOnce(rejectedResult());
    prisma.payment.updateMany.mockResolvedValue({ count: 1 });

    const result = await rejectPayment(paymentId, ownerId, 'Not received');

    expect(result).toMatchObject({ status: 'REJECTED' });
  });

  it('owner rejects on behalf of a credential-less placeholder receiver', async () => {
    const placeholderId = 'placeholder-1';
    prisma.payment.findUnique
      .mockResolvedValueOnce(pendingPaymentTo(placeholderId))
      .mockResolvedValueOnce(rejectedResult());
    prisma.payment.updateMany.mockResolvedValue({ count: 1 });

    const result = await rejectPayment(paymentId, ownerId, 'Not received');

    expect(result).toMatchObject({ status: 'REJECTED' });
  });

  it('a user who is neither the receiver nor the owner still gets 403', async () => {
    prisma.payment.findUnique.mockResolvedValueOnce(pendingPaymentTo(receiverId));

    await expect(rejectPayment(paymentId, otherId, 'nope')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });

    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
  });
});
