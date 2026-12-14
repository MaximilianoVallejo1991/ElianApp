# Archive Report: Placeholder Members

**Change name**: placeholder-members
**Status**: COMPLETE
**Archive date**: 2026-12-14

## Executive summary

Shipped credential-less "placeholder" members in ElianApp. Two real payment situations broke before: (1) one friend pays everything and waits for transfers back, with no way to add non-registered participants to expense splits, and (2) some people won't sign up for a one-time outing. Solution: allow group owners to create `User` rows with no email and no password, then let the actual person claim and self-enroll credentials anytime later—on the same `User.id`, preserving all prior expense history. Distinct from the multi-use invite token; claim is single-use, bound to one placeholder, 24-hour expiry, delivered as four chained PRs (schema-auth → crud → claim → payment-bypass). Backend-only slice 1; UI deferred to slice 2. Shipped with zero regressions: 166/166 backend tests, 52/52 frontend tests (unchanged).

## Four PRs merged to main

| PR | Base | Content | Lines (prod+test) | Status |
|----|------|---------|-----:|--------|
| #16 | main | Schema migration (nullable hashedPassword + claimToken fields), ADR-8 auth guards (login/generateResetToken/comparePassword/resetPassword override), findUnique→findFirst fixes on auth/membership, mock harness extended (`user`/`groupMember` delegates). Verify: auth/password/migration/invite tests. | ~240 | Merged |
| #17 | #16 | addPlaceholder / renamePlaceholder / removal coverage, new endpoints (POST .../members/placeholder, PATCH .../members/:userId/name), group.schemas.js placeholder schemas. Verify: membership service test suite. Review-addendum (commit 21763fa): within-group display-name uniqueness enforcement. | ~180 | Merged |
| #18 | #17 | generateClaimLink / validateClaimToken / consumeClaimToken (single-use claim flow separate from multi-use invite), new claim.routes.js (dual-mounted like invite), auth.schemas.js consumeClaimSchema. PR3 review fixes: router split, NOT_A_PLACEHOLDER guard, assertAtomicTransition reorder, within-group nickname re-check in transaction. Verify: invite/claim-concurrency tests. | ~220 | Merged |
| #19 | main | Payment accept/reject owner bypass: `if (payment.toUserId !== userId && payment.group.ownerId !== userId)` added to both functions (ADR-9), applied to ALL members deliberately not narrowed to placeholders. No schema/migration/auth/claim changes. Verify: payment service + payment-concurrency tests. | ~40 | Merged |

Total estimated changed lines for all four: 680 (above the initial 400-line budget; chained delivery accepted by user). Real test run confirmed: backend 166/166 (15 files, +1 file and +8 tests added in this batch), frontend 52/52 (unchanged). No regressions.

## Key architectural decisions and why rejected alternatives were rejected

**ADR-1: Display name lives on `User.nickName`, unique only where `email IS NOT NULL` (partial index).**
- Placeholder display is already a shipped contract: frontend reads `nickName` in 46 places across 10 files (GroupDetail, RegisterPage, settlements, payer picker, etc.). Slice 1 is backend-only. Any option that stops populating or renames the field renders every placeholder blank in production until UI ships.
- Alternative A (new `User.name` field, coalesce in JS): requires 49-site refactor + a deep shape-aware walk at every read endpoint. Prisma result-extension could fix that but is invisible to unit tests (plain-object mock in `lib/__mocks__/prisma.js`). Deferred as fallback.
- Alternative B (per-group `GroupMember.displayName`): solves a problem that doesn't exist. Placeholder rows are group-scoped by design; `Expense.payer` relation has no group context, making it unreachable from 49 of 53 selects. Rejected on YAGNI.
- Alternative C (drop uniqueness entirely): destroys the handle semantics `inviteMember` depends on ("invite by nickName" is a financial authorization path). Worst rollback: requires de-duplicating nickNames across all real accounts post-migration.
- **Decision: D is the only one that respects the wire contract, preserves invite-by-nickName authorization, and costs zero projection-site edits.** The partial index is preview-feature but already established here (see `@@unique([groupId], where: { isCurrent: true })` on period.service.js).

**ADR-3: Claim is a separate flow, not a third branch of `consumeInviteToken`.**
- Invite token: group-scoped, multi-use (7 days), must check the cap.
- Claim token: user-scoped, single-use, must NOT re-check cap for ACTIVE (row already in slot) but MUST for REMOVED reactivation.
- These two requirements are incompatible inside one function. Separate implementation with explicit cross-reference comments guarantees they never get DRY'd together and broken.

**ADR-9: Group owner can accept/reject payments on behalf of ANY member—not just placeholders.**
- Product decision: owner may mark payment received for someone who might disagree. Tradeoff deliberately accepted.
- Consequence: `createdById` and `payerId` now drive both identity AND authorization. Already the case for other owner bypasses (expense creation, permissions).
- Not narrowed to placeholders: every regression test proves the bypass works for real, credentialed members too.
- No new race introduced: `assertAtomicTransition` already guards with `status: 'PENDING'` inside the transaction.

## Specs synced to the live tree (`openspec/specs/`)

| Capability | Action | What changed |
|---|---|---|
| `placeholder-members` | NEW | Full specification for credential-less members, single-use claim, claim-token lifecycle, no-credential-exposure guarantee. |
| `user-auth` | Modified | Login rejects credential-less rows explicitly; registration tolerates NULL-email placeholders without collision; both guarded at three layers (login, generateResetToken, comparePassword). |
| `payment-acceptance` | Modified | Accept and Reject now allow owner bypass on behalf of any member, always. Consequence deliberately stated: unilateral power on behalf of real accounts, accepted. |
| `group-membership` | Added | Placeholder creation is distinct from invitation, creates ACTIVE member immediately, no token generated. Claim is a third terminal outcome of token lifecycle, orthogonal to ordinary invites. |
| `group-management` | Added | Member identity must never render blank in any projection, including placeholders with NULL email. Display name strategy is implementation-scoped (design.md specifies `nickName`), observable outcome is globally required. |

**All 20 live specs scanned for conflicts with these changes: none found.** The nullable `hashedPassword` schema change is backward-compatible; existing rows all have values set, so the partial unique index on `nickName` stays bit-identical to the old global index during migration.

## Verification

**Tests**: `pnpm --filter backend test && pnpm --filter frontend test` — 166/166 backend (15 files), 52/52 frontend (4 files). Both match the briefed numbers exactly.

**Spec Compliance**: 20 of 24 scenario/requirement facets have direct covering tests. 4 are PARTIAL but correct-by-construction: (1) NULL/empty-email login rejected — Prisma findUnique-by-null never matches, correct by semantics; (2) registration-vs-placeholder EMAIL_EXISTS non-interference — placeholder email always NULL, never collides, correct by construction; (3) claim-vs-invite non-interference — separate token tables and flows, disjoint by design; (4) group-details projection rendering placeholder name — ADR-1 argument (untouched 53 selects) proves it, not independently tested. None are CRITICAL.

**ADRs 1–9**: All shipped exactly as designed. Two explicitly flagged "do not narrow/change later" instructions (ADR-8 resetPassword override guard, ADR-9 no-placeholder-narrowing on payment bypass) are present in code and enforced by comments + tests.

**Review-discovered fixes** (all verified present): PR2 addendum isNicknameTakenInGroup (applied to addPlaceholder, renamePlaceholder, consumeClaimToken); PR3 router split (groupClaimRoutes owner-protected, tokenClaimRoutes public); PR3 NOT_A_PLACEHOLDER guard on generateClaimLink; PR3 assertAtomicTransition reorder with new concurrency test actually exercising REMOVED branch; PR3 within-group nickname re-check in transaction.

**No coverage lost**: One deleted test (redundant generateResetToken guard) and one renamed test (old test could never hit REMOVED branch) both checked for honesty by diff inspection — both legitimate, net coverage gain on the renamed test.

## Deferred / not fixed in this change

- **Frontend UI**: Explicitly out of scope (slice 2). Placeholders exist and are claimable; UI ships later.
- **Login rate limiting**: Pre-existing gap, non-goal per proposal, explicitly deferred as follow-up.
- **Cap-check TOCTOU on REMOVED reactivation**: Identical pre-existing pattern in `consumeInviteToken`, deferred to a dedicated change covering both flows.
- **Removal of a placeholder with expense history**: Reuses `removeMember` unchanged (soft-delete), preserving all history. Orphan `User` row (no email, no login, removed membership) is acceptable cost; noted for follow-up only if ever visible.
- **Per-group `GroupMember.displayName` label semantics**: Not needed for placeholders (group-scoped by design); rejected as YAGNI.

## Accepted risks carried forward

7 risks surfaced during review and deliberately accepted (not reported as defects):

1. **`inviteMember` has no guard for a target with neither email nor nickName.** Unreachable via `inviteSchema`'s `z.union`, which forces one of the two shapes at validation. Confirmed unchanged.
2. **Cap-check TOCTOU on REMOVED reactivation in `consumeClaimToken`.** Two near-cap REMOVED placeholders can both pass a plain count. Identical pattern pre-exists in `consumeInviteToken`; deferred.
3. **`generateClaimLink` check-then-act on credential guard, missing null guard.** Both unreachable today (membership lookup guarantees row exists before credential read).
4. **`invite.routes.js` dual-mount anti-pattern and undefined-param 500.** Pre-existing, explicitly not "DRY"-ed into claim.routes.js (see that file's header comment).
5. **No login rate limiting anywhere in backend.** Pre-existing, non-goal.
6. **No supertest/controller-integration tests repo-wide.** Standing convention, not a defect of this change.
7. **Stale doc references in tasks.md and design.md line citations.** Accepted after three review rounds; fallback clauses never exercised.

**Two post-implementation follow-ups named:**
- Split `nickName`'s handle role (identity key for accounts) from its display-name role (owner-assigned label for placeholders). ADR-1 deliberately punted this for later when the tradeoff justifies the work.
- Add `prisma migrate deploy` to Render's build or pre-deploy hook. Production silently drifted one migration behind during this cycle; migration pipeline gap needs plugging.

## Sign-off

**All 46 tasks (0.1, 1.1-1.14, 2.1-2.12, 3.1-3.14, 4.1-4.4) are genuinely implemented** and spot-checked against source, not rubber-stamped. The change is merged on `main` at commit `c35d1de`. Render deployment completed 2026-12-14 with production database migration applied before code rollout (migration-first deploy). Database is now at 20261213150000_placeholder_members_schema; code at all four commits. No rollback needed; zero regressions detected.

The placeholder-members change is archived and the SDD cycle is closed.
