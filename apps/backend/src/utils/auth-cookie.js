import { signToken } from './jwt.js';

// ---------------------------------------------------------------------------
//  Shared session-cookie contract.
// ---------------------------------------------------------------------------
//  Extracted from auth.controller.js so every flow that should leave the
//  caller logged in — register, login, and a successful placeholder claim
//  (invite.controller.js's consumeClaim) — sets the exact same cookie.
//  Keeping one copy means the two call sites can never drift into two
//  sessions with different security properties.
//
//  Cookie contract:
//    Name:    token
//    Flags:   httpOnly, secure, sameSite=lax
//    Max age: 7 days (604800000 ms)
// ---------------------------------------------------------------------------

/** Shared cookie base options (used for both set and clear). */
export const COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
};

/** Full options used when setting the JWT cookie. */
export const LOGIN_COOKIE = {
  ...COOKIE_BASE,
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

/**
 * Sign a JWT for the given user and set it as the httpOnly session cookie.
 *
 * @param {import('express').Response} res
 * @param {{ id: string, email: string }} user
 */
export function setAuthCookie(res, user) {
  const token = signToken({ userId: user.id, email: user.email });
  res.cookie('token', token, LOGIN_COOKIE);
}
