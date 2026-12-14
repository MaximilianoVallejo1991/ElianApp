import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { consumeClaimSchema } from '../schemas/auth.schemas.js';
import * as inviteController from '../controllers/invite.controller.js';

// ---------------------------------------------------------------------------
//  Claim Routes
// ---------------------------------------------------------------------------
//  TWO separate routers, each mounted EXACTLY ONCE in index.js:
//    - `groupClaimRoutes` (mergeParams) — `/groups/:groupId`
//        POST /members/:userId/claim-link  (protected — owner only)
//    - `tokenClaimRoutes` (public)        — `/claims`
//        GET  /:token                     (public — validate)
//        POST /:token                     (public — single-use consume)
//
//  WHY split, instead of one router mounted twice (as invite.routes.js
//  still does): mounting the SAME router at both `/claims` and
//  `/groups/:groupId` made every route on it reachable from BOTH mount
//  points. That single mistake produced two confirmed defects here:
//    1. POST /claims/members/:userId/claim-link became reachable by any
//       authenticated user with `req.params.groupId === undefined`, which
//       crashed `prisma.group.findUnique({ where: { id: undefined } })`
//       with an unhandled 500 instead of a clean 404.
//    2. GET|POST /groups/:groupId/:token became reachable — the GET was
//       dead code (inviteRoutes' own catch-all `GET /:token` already wins
//       for that shape) and the POST was live but its auth requirement
//       depended on sibling routers' mount order, not on anything declared
//       here.
//  Two routers, each mounted once, make every route reachable from exactly
//  the one mount point it was written for.
//
//  `invite.routes.js` has the SAME dual-mount pattern and the SAME
//  `undefined`-param 500 at `POST /invites/invite-link`. That is
//  pre-existing and deliberately NOT fixed here — out of this PR's scope —
//  but is flagged so nobody "DRYs" this split back into a shared double
//  mount.
// ---------------------------------------------------------------------------

// --- Protected: generate claim link (owner only) ----------------------------
// POST /groups/:groupId/members/:userId/claim-link
export const groupClaimRoutes = Router({ mergeParams: true });
groupClaimRoutes.post('/members/:userId/claim-link', authenticate, inviteController.generateClaim);

// --- Public: validate + consume claim token ----------------------------------
export const tokenClaimRoutes = Router();

// GET /claims/:token
tokenClaimRoutes.get('/:token', inviteController.validateClaim);

// POST /claims/:token
tokenClaimRoutes.post('/:token', validate(consumeClaimSchema), inviteController.consumeClaim);
