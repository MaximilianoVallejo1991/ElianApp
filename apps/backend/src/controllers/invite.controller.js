import * as inviteService from '../services/invite.service.js';
import { setAuthCookie } from '../utils/auth-cookie.js';

// ---------------------------------------------------------------------------
//  Invite Controller
// ---------------------------------------------------------------------------
//  Request / response layer for invitation links.
//  Express 5 automatically forwards rejections from async handlers to the
//  error middleware — no manual try/catch required.
// ---------------------------------------------------------------------------

/**
 * POST /groups/:groupId/invite-link  (PROTECTED, owner only)
 *
 * Generates a shareable invite URL with an expiring token.
 * The authenticated user must be the group owner.
 */
export async function generate(req, res) {
  const { groupId } = req.params;
  const result = await inviteService.generateInviteLink(groupId, req.user.userId);
  res.status(201).json(result);
}

/**
 * GET /invites/:token  (PUBLIC)
 *
 * Validates an invite token and returns group info for the registration page.
 * Returns 404 if the token is invalid; 410 if expired.
 */
export async function validate(req, res) {
  const { token } = req.params;
  const groupInfo = await inviteService.validateInviteToken(token);
  res.status(200).json(groupInfo);
}

/**
 * POST /invites/:token/accept  (PROTECTED — logged-in user)
 *
 * Allows an already-authenticated user to join a group via invite link.
 * Consumes the invite token and creates an ACTIVE GroupMember record.
 */
export async function accept(req, res) {
  const { token } = req.params;
  const userId = req.user.userId;
  const result = await inviteService.consumeInviteToken(token, userId);
  res.status(200).json(result);
}

// ---------------------------------------------------------------------------
//  Claim Flow (placeholder-members) — SEPARATE from the invite flow above.
//  See invite.service.js's "Claim Flow" section for the cross-reference.
// ---------------------------------------------------------------------------

/**
 * POST /groups/:groupId/members/:userId/claim-link  (PROTECTED, owner only)
 *
 * Issues a single-use claim link bound to one specific placeholder member.
 */
export async function generateClaim(req, res) {
  const { groupId, userId: targetUserId } = req.params;
  const result = await inviteService.generateClaimLink(groupId, targetUserId, req.user.userId);
  res.status(201).json(result);
}

/**
 * GET /claims/:token  (PUBLIC)
 *
 * Validates a claim token and returns the bound placeholder's info for
 * the claim page to display. Returns 404 if invalid; 410 if expired.
 */
export async function validateClaim(req, res) {
  const { token } = req.params;
  const info = await inviteService.validateClaimToken(token);
  res.status(200).json(info);
}

/**
 * POST /claims/:token  (PUBLIC, single-use)
 *
 * Consumes a claim token: sets the claimer-chosen email/password/nickName
 * on the SAME existing User row the token is bound to. On success, logs
 * the claimer in with the same session cookie `register`/`login` use
 * (auth.controller.js) — otherwise the claimer submits their own
 * credentials and lands still logged out, which reads as failure. Any
 * rejection from `consumeClaimToken` (expired, already claimed,
 * EMAIL_EXISTS, NICKNAME_EXISTS, GROUP_FULL) propagates before this line
 * runs, so a failed claim never sets a cookie.
 */
export async function consumeClaim(req, res) {
  const { token } = req.params;
  const result = await inviteService.consumeClaimToken(token, req.body);
  setAuthCookie(res, result);
  res.status(200).json(result);
}
