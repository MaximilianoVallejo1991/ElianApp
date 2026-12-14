import { vi, describe, it, expect, beforeEach } from 'vitest';

/**
 * Regression coverage for the `LOGIN_COOKIE` extraction (claim-session
 * change): `register`/`login` must keep setting the `token` cookie with
 * the exact same options after `LOGIN_COOKIE` moves out of this file and
 * into the shared `utils/auth-cookie.js` module. No controller-level test
 * harness exists in this repo yet (no supertest) — handlers are called
 * directly against a minimal hand-rolled fake `res`, mirroring the
 * service-layer mock idiom used across `src/services/__tests__/*`.
 */
vi.mock('../../services/auth.service.js');
vi.mock('../../utils/jwt.js');

import * as authService from '../../services/auth.service.js';
import { signToken } from '../../utils/jwt.js';
import { register, login } from '../auth.controller.js';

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

describe('register', () => {
  it('sets the token cookie with httpOnly/secure/maxAge options on success', async () => {
    const user = { id: 'user-1', email: 'a@example.com' };
    authService.register.mockResolvedValue(user);
    signToken.mockReturnValue('signed-jwt');

    const req = { body: { email: 'a@example.com', nickName: 'A', password: 'pw' } };
    const res = fakeRes();

    await register(req, res);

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
    expect(res.statusCode).toBe(201);
    expect(res.body).toEqual(user);
  });
});

describe('login', () => {
  it('sets the token cookie with httpOnly/secure/maxAge options on success', async () => {
    const user = { id: 'user-1', email: 'a@example.com' };
    authService.login.mockResolvedValue(user);
    signToken.mockReturnValue('signed-jwt');

    const req = { body: { email: 'a@example.com', password: 'pw' } };
    const res = fakeRes();

    await login(req, res);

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
    expect(res.body).toEqual(user);
  });
});
