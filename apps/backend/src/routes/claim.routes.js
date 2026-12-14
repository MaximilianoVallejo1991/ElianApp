import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { consumeClaimSchema } from '../schemas/auth.schemas.js';
import * as inviteController from '../controllers/invite.controller.js';

// ---------------------------------------------------------------------------
//  Claim Routes
// ---------------------------------------------------------------------------
//  Two mount points in index.js, mirroring invite.routes.js's dual mount:
//    - /groups/:groupId/members/:userId/claim-link  (protected — owner only)
//    - /claims                                       (public — token validate+consume)
//
//  This single router handles both via mergeParams.
// ---------------------------------------------------------------------------

const router = Router({ mergeParams: true });

// --- Protected: generate claim link (owner only) ----------------------------
// POST /groups/:groupId/members/:userId/claim-link
router.post('/members/:userId/claim-link', authenticate, inviteController.generateClaim);

// --- Public: validate claim token --------------------------------------------
// GET /claims/:token
router.get('/:token', inviteController.validateClaim);

// --- Public: consume claim token (single-use) --------------------------------
// POST /claims/:token
router.post('/:token', validate(consumeClaimSchema), inviteController.consumeClaim);

export default router;
