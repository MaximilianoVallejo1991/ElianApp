import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Covers the claim-session gap: `consumeClaim` must authenticate the
 * claimer on success (same cookie `register`/`login` set), and must NOT
 * set a cookie on any failure path — a failed claim must never hand out a
 * session. No controller-level test harness exists in this repo (no
 * supertest) — the handler is called directly against a minimal
 * hand-rolled fake `res`, mirroring the service-layer mock idiom used
 * across `src/services/__tests__/*`.
 */
vi.mock('../../services/invite.service.js');
vi.mock('../../utils/jwt.js');

import * as inviteService from '../../services/invite.service.js';
import { signToken } from '../../utils/jwt.js';
import { consumeClaim } from '../invite.controller.js';
import { AppError } from '../../utils/errors.js';

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    cookieCalls: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    cookie(name, value, options) {
      this.cookieCalls.push({ name, value, options });
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('consumeClaim', () => {
  it('sets the token cookie with the same options register/login use on a successful claim', async () => {
    const claimed = { id: 'placeholder-1', email: 'carlos@example.com', nickName: 'carlos_real' };
    inviteService.consumeClaimToken.mockResolvedValue(claimed);
    signToken.mockReturnValue('signed-jwt');

    const req = {
      params: { token: 'raw-token' },
      body: { email: 'carlos@example.com', password: 'ChosenPass1', nickName: 'carlos_real' },
    };
    const res = fakeRes();

    await consumeClaim(req, res);

    expect(res.cookieCalls).toHaveLength(1);
    expect(res.cookieCalls[0]).toMatchObject({
      name: 'token',
      value: 'signed-jwt',
      options: expect.objectContaining({
        httpOnly: true,
        secure: true,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(claimed);
  });

  it('does not set a cookie when the claim fails because the token was already used', async () => {
    inviteService.consumeClaimToken.mockRejectedValue(
      new AppError('ALREADY_CLAIMED', 409, 'This claim link has already been used'),
    );

    const req = { params: { token: 'raw-token' }, body: {} };
    const res = fakeRes();

    await expect(consumeClaim(req, res)).rejects.toMatchObject({ code: 'ALREADY_CLAIMED' });
    expect(res.cookieCalls).toHaveLength(0);
  });

  it('does not set a cookie when the claim fails because the email already belongs to a real account', async () => {
    inviteService.consumeClaimToken.mockRejectedValue(
      new AppError('EMAIL_EXISTS', 400, 'Email already registered'),
    );

    const req = { params: { token: 'raw-token' }, body: {} };
    const res = fakeRes();

    await expect(consumeClaim(req, res)).rejects.toMatchObject({ code: 'EMAIL_EXISTS' });
    expect(res.cookieCalls).toHaveLength(0);
  });
});
