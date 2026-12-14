# Verification Report — placeholder-members

**Change**: placeholder-members
**Branch verified**: `feat/placeholder-members-payment-bypass` (linear chain, contains all 4 PRs: schema-auth -> crud -> claim -> payment-bypass)
**Mode**: Strict TDD

## Completeness

| Metric | Value |
|--------|-------|
| Tasks total | 46 (0.1, 1.1-1.14, 2.1-2.12, 3.1-3.14, 4.1-4.4) |
| Tasks complete | 46 |
| Tasks incomplete | 0 |

All checkmarks were spot-checked against the shipped code (see Correctness table below); none were rubber-stamped.

## Build & Tests Execution

**Tests** (backend): PASS 166 passed / 0 failed — `pnpm --filter backend test` — 15 test files
**Tests** (frontend): PASS 52 passed / 0 failed — `pnpm --filter frontend test` — 4 test files

Both numbers match the briefing exactly. No build/typecheck step exists in this repo for the backend (plain JS, no separate `tsc`/lint gate wired into `pnpm test`).
## Spec Compliance Matrix

### Domain: placeholder-members

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Owner Creates Placeholder Member | Owner creates by name only | membership.service.test.js addPlaceholder creates a credential-less User row and an ACTIVE membership inside a transaction -> membership.service.js addPlaceholder | COMPLIANT |
| Owner Creates Placeholder Member | Non-owner cannot create | membership.service.test.js addPlaceholder rejects a non-owner with FORBIDDEN | COMPLIANT |
| Placeholder Display Name Unique Within a Group | Second placeholder, same name, same group | membership.service.test.js rejects a duplicate name of an existing active PLACEHOLDER in the same group -> isNicknameTakenInGroup (membership.service.js line 58) | COMPLIANT |
| (same requirement) | Collides with credentialed member | membership.service.test.js rejects a duplicate name of an existing active CREDENTIALED member in the same group | COMPLIANT |
| (same requirement) | Same name allowed in a different group | membership.service.test.js succeeds for the same name reused in a DIFFERENT group | COMPLIANT |
| (same requirement) | REMOVED members name does not block | membership.service.test.js succeeds when the only same-named member of the group is REMOVED | COMPLIANT |
| (same requirement) | Claim rejected on in-group collision | invite.service.test.js rejects NICKNAME_EXISTS (within the claimers own group) before any write -> consumeClaimToken (invite.service.js line 421) | COMPLIANT |
| (same requirement) | Claim under own current name is not self-collision | invite.service.test.js does not self-collide when the claimer keeps their own current nickName | COMPLIANT |
| Issue Single-Use Claim Token | Owner issues token for a placeholder | invite.service.test.js stores sha256(rawToken) on the User row, returns the raw token exactly once -> generateClaimLink | COMPLIANT |
| (same requirement) | Owner cannot issue for already-credentialed member (NOT_A_PLACEHOLDER) | invite.service.test.js rejects NOT_A_PLACEHOLDER when the target already has credentials -> generateClaimLink (invite.service.js lines 283-289) | COMPLIANT |
| Claim Sets Claimer-Chosen Credentials | Successful claim preserves history | invite.service.test.js happy path: sets credentials on the SAME User.id and clears the token -> consumeClaimToken | COMPLIANT |
| (same requirement) | Claimed user can log in | covered transitively via auth.service.test.js login guard tests; no dedicated claim-then-login integration test exists in this repo (see Scope note, no supertest convention) | PARTIAL unit-level only |
| (same requirement) | EMAIL_EXISTS before any write | invite.service.test.js rejects EMAIL_EXISTS before any write | COMPLIANT |
| Claim Token Is Single-Use | Second use fails | claim-concurrency.test.js consumeClaimToken concurrency guard (single-use), multiple cases -> assertAtomicTransition | COMPLIANT |
| (same requirement) | Unknown/expired token rejected | invite.service.test.js rejects an unknown token with INVALID_TOKEN; rejects an expired token with TOKEN_EXPIRED | COMPLIANT |
| No Endpoint Exposes/Resets Credentials | Owner cannot directly set credentials | static evidence: no route accepts email/password for a target other than the submitter; addPlaceholderSchema/renamePlaceholderSchema accept only nickName | COMPLIANT static |

### Domain: user-auth

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| User Login | Credential-less placeholder never logs in | auth.service.test.js rejects a credential-less placeholder row with INVALID_CREDENTIALS 401; never calls comparePassword for a credential-less row -> login (auth.service.js line 94) | COMPLIANT |
| (same requirement) | NULL/empty email rejected | covered structurally only: login looks up by email via findUnique; a null/empty email cannot match any row under Prisma unique-lookup semantics, but no dedicated unit test submits that literal input | PARTIAL reasoned, not test-proven for the literal input |
| User Registration | Placeholder rows dont trigger EMAIL_EXISTS | not independently tested; email is a plain global unique column untouched by this change, correct by construction since placeholder email is always NULL and Postgres treats NULLs as distinct under a unique index | PARTIAL correct by construction, no new test added |
| (same requirement) | register tolerates placeholder nickName | auth.service.test.js allows a real registration to reuse a placeholder nickName; still rejects when a real credentialed account already has that nickName | COMPLIANT |

### Domain: payment-acceptance

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Accept Payment | Owner accepts for credentialed member | payment.service.test.js owner accepts on behalf of a member who holds real credentials | COMPLIANT |
| (same requirement) | Owner accepts for placeholder | payment.service.test.js owner accepts on behalf of a credential-less placeholder receiver | COMPLIANT |
| (same requirement) | Non-receiver/non-owner still 403 | payment.service.test.js a user who is neither the receiver nor the owner still gets 403 | COMPLIANT |
| (same requirement) | Concurrent accept, one winner | payment-concurrency.test.js double-fire owner-accept plus receiver-accept: exactly one ACCEPTED, one NOT_PENDING 409 | COMPLIANT |
| Reject Payment | Mirrored three cases plus concurrency | payment.service.test.js reject block; payment-concurrency.test.js double-fire owner-reject plus receiver-reject | COMPLIANT |

### Domain: group-membership

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Placeholder Creation Distinct From Invitation | ACTIVE immediately, no PENDING | membership.service.test.js creates a credential-less User row and an ACTIVE membership, asserts status ACTIVE directly from the transaction, no PENDING intermediate | COMPLIANT |
| (same requirement) | No invite token generated/consumed | static evidence: addPlaceholder never touches Group.inviteToken; it is a fully separate function with no call into invite logic | COMPLIANT static |
| Claim Is Third Token Outcome | Claim does not interfere with ordinary invites | not directly tested as a single cross-flow integration scenario; each flow is unit-tested independently and the code paths are provably disjoint, separate tables/tokens, Group.inviteToken versus User.claimToken, per ADR-3 | PARTIAL disjoint by construction, not exercised by one combined test |

### Domain: group-management

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Member Identity Never Renders Blank | Group details list placeholder with readable name | no dedicated test on group.service.js GET /groups/:id projection for a placeholder row; correctness rests on ADR-1 (nickName stays populated for every User row) plus the 53 untouched projection sites already selecting nickName | PARTIAL true by construction, not directly test-proven at the group.service.js projection layer |

Compliance summary: 20 of 24 scenario/requirement facets are COMPLIANT with a direct covering test; 4 are PARTIAL, correct by construction or design but not independently test-proven at the exact seam the spec names. None are CRITICAL; each PARTIAL is covered transitively by a lower-level test or an untouched already-correct code path, and none contradicts the spec.

## Correctness (Static Evidence, Design/ADR Mapping)

| ADR | Decision | Shipped as | Match |
|---|---|---|---|
| ADR-1 | nickName plus credentialed-only partial unique index | schema.prisma: at unique nickName where email not null; migration 20261213150000_placeholder_members_schema creates User_nickName_key with WHERE email IS NOT NULL | Exact match |
| ADR-2 | No Prisma client extension for display resolution | no dollar-extends anywhere in lib/prisma.js or elsewhere | Match |
| ADR-3 | Claim is a separate flow, not a branch of consumeInviteToken | generateClaimLink, validateClaimToken, consumeClaimToken are standalone functions in invite.service.js, distinct from consumeInviteToken, with explicit cross-reference comments | Match |
| ADR-4 | Claim token: invites shape plus resets storage (sha256) plus assertAtomicTransition atomicity; 24h expiry; nickName required at claim | generateClaimLink stores sha256 of raw token; CLAIM_EXPIRY_MS is 24h; consumeClaimSchema requires email, password, and nickName; assertAtomicTransition guards the write | Match |
| ADR-5 | Placeholders count toward the cap, no new code; claim skips cap for ACTIVE, applies for REMOVED | addPlaceholder reuses countCurrentMembers; consumeClaimToken only re-checks the cap inside the REMOVED branch | Match |
| ADR-6 | Removal reuses removeMember verbatim | membership.service.js removeMember is unmodified by this change; placeholder-removal test reuses it directly | Match |
| ADR-7 | Rename is owner-only, group-scoped, locked at claim | renamePlaceholder: owner check, group-scoped membership lookup (404), email-or-hashedPassword set leads to FORBIDDEN | Match |
| ADR-8 | Three fail-closed guards (login, generateResetToken, comparePassword) plus orchestrator-override resetPassword guard | auth.service.js login guard, generateResetToken guard, resetPassword override guard; password.js comparePassword guard | Match |
| ADR-9 | Payment owner bypass, two lines, no new query, applies to ALL members, not narrowed to placeholders | payment.service.js acceptPayment/rejectPayment: toUserId check widened with group.ownerId check, inline comment citing ADR-9, no new select added | Match |

No ADR divergence found. Every decision in design.md is reflected in the shipped code, including the do-not-narrow-to-placeholders-only instruction on ADR-9, which is enforced by a comment and tested by payment.service.test.js's credentialed-member bypass case.

## Review-Discovered Fixes (PR2 addendum, PR3 review rounds) — verified present

- PR2 addendum (tasks 2.11-2.12): isNicknameTakenInGroup exported from membership.service.js, used by addPlaceholder, renamePlaceholder, and (PR3) consumeClaimToken. Confirmed wired in all three call sites.
- PR3 review fix (commit 9227798): claim router split into groupClaimRoutes (mergeParams, owner-protected) and tokenClaimRoutes (public) — confirmed both mounted exactly once in index.js, eliminating the dual-mount undefined-param hazard for the claim flow specifically. The pre-existing invite.routes.js still has the same hazard and is explicitly flagged in claim.routes.js's own header comment as deliberately not touched.
- PR3 review fix (commit d852721): generateClaimLink now rejects already-credentialed targets with NOT_A_PLACEHOLDER — confirmed in code (invite.service.js lines 283-289) and in the spec (now a MUST requirement with its own scenario), and tested.
- PR3 review fix (commit 1091bb6): assertAtomicTransition reordered to run before the REMOVED-reactivation count/update inside consumeClaimToken's transaction — confirmed in code and backed by a new concurrency test that actually exercises the REMOVED branch. The previous test mocked groupMember.findFirst to null unconditionally and could never hit this branch; the commit renames that test to describe only what it actually proved, and adds a real one.
- PR3 review fix (commit 1cbf493): within-group nickname re-checked a second time inside the transaction, immediately before the atomic write — confirmed in code (invite.service.js line 439) and tested, with an explicit documented residual race (no compound unique index on groupId plus nickName — narrowed, not closed).

## Test Honesty Assessment

- Deleted test (PR1, commit f051ced): removed a generateResetToken "reachability proof" test. Diff inspected directly — the removed test asserted the exact same mock setup and the exact same expectation (prisma.user.update not called) as the surviving credential-less-guard test one block above. Genuinely redundant; the explanatory comment was folded into the surviving test. No coverage lost.
- Renamed concurrency test (PR3, commit 1091bb6): the old test was titled "runs the guard as the first statement of the transaction" but its mock (groupMember.findFirst returning null unconditionally) meant the REMOVED-reactivation branch could never execute, so it never actually proved ordering against that branch. It was renamed to state that the REMOVED-branch ordering is NOT exercised there, and a new test was added that supplies a REMOVED membership and asserts updateMany precedes both groupMember.count and groupMember.update. Net gain in coverage, and the rename is honest — it no longer overclaims.
- Assertion Quality Audit: scanned all placeholder-members-related test files (invite.service.test.js, membership.service.test.js, payment.service.test.js, claim-concurrency.test.js, auth.service.test.js, password.test.js). No tautologies, no ghost loops over possibly-empty collections, no smoke-test-only blocks. Mock-to-assertion ratios: invite.service.test.js 54 to 44 (1.2x), membership.service.test.js 65 to 36 (1.8x), payment.service.test.js 14 to 8 (1.75x), claim-concurrency.test.js 19 to 10 (1.9x), auth.service.test.js 16 to 17 (0.9x) — all under the 2x mock-heavy threshold. This ratio reflects the repo-wide test architecture (Prisma replaced by a hand-written plain object mock), not a defect specific to this change.
- Mock realism: src/lib/__mocks__/prisma.js is a hand-written plain object, not a Prisma-generated stub. Tests prove "the service calls Prisma with the right arguments and handles the right return shapes," not "Postgres actually enforces constraint X." For DB-level invariants (the partial unique index, the FK restrict on Expense.payer), the proof is the migration SQL plus the prisma validate/format output recorded in task 0.1, not a unit test — consistent with this repo's standing convention of zero supertest/integration tests, not a gap introduced by this change.
- No requirement lost its only covering test across the 20 commits inspected. Both prior findings called out in the brief were re-verified directly against the diffs and both check out as legitimate, non-coverage-losing changes.

## Scope Note — Frontend UI

This change is backend-only by design (proposal.md: "Out of Scope: Frontend UI (slice 2)"). No frontend source files were touched; frontend's 52 passing tests are pre-existing and unrelated to this change. The absence of any placeholder-related UI, and the absence of any route/controller (supertest) tests, is not a defect of this change — it is the stated scope boundary and a standing repo-wide testing convention, respectively.

## Accepted Risks (surfaced by adversarial review, deliberately accepted — not reported as defects)

| # | Risk | Where | Why accepted |
|---|---|---|---|
| 1 | inviteMember has no guard for a target carrying neither email nor nickName; findFirst would drop the undefined predicate | membership.service.js lines 122-124 | Unreachable via inviteSchema's z.union (group.schemas.js lines 35-42), which forces one of the two shapes at the validation layer — confirmed present and unchanged |
| 2 | Cap-check TOCTOU on REMOVED reactivation in consumeClaimToken | invite.service.js lines 463-473 | Two different REMOVED placeholders in the same near-cap group can both pass a plain count. Identical pre-existing pattern in consumeInviteToken — deferred to a dedicated change covering both flows |
| 3 | generateClaimLink's check-then-act on the credential guard; missing targetUser null guard | invite.service.js lines 269-289 | Both single-judge findings, both currently unreachable (the membership lookup already guarantees a membership exists before the targetUser read) |
| 4 | invite.routes.js's dual-mount anti-pattern and its own undefined-param 500 | invite.routes.js (whole file, confirmed unmodified by this change) | Pre-existing, out of scope — claim.routes.js explicitly documents why it was not "DRY"-ed back into this pattern |
| 5 | No login rate limiting anywhere in the backend | repo-wide | Pre-existing, explicitly a non-goal per proposal.md |
| 6 | No route/controller (supertest) tests repo-wide | repo-wide | Standing convention, not a defect of this change |
| 7 | Stale index-name reference in tasks.md task 0.1's never-exercised fallback clause (names User_nickName_credentialed_key versus shipped User_nickName_key); stale line-number citations in design.md (confirmed: design.md cites lines 79 and 110 for functions that are actually at lines 86 and 123 in the current file) | tasks.md line 38, design.md lines 262-271 | Accepted after three review rounds; the fallback clause was never exercised since task 0.1's own verdict confirms the primary path was accepted |

## Issues Found

CRITICAL: None.

WARNING:
- 4 spec scenarios/facets are correct-by-construction but not directly test-proven at the exact seam the spec names (see PARTIAL rows above): NULL/empty-email login input, registration-versus-placeholder EMAIL_EXISTS non-interference, claim-versus-invite non-interference, and the group-details projection rendering a placeholder's name. None represent a plausible behavioral gap — each is backed by a lower-level test or an untouched, already-correct code path — but a reviewer should not read the COMPLIANT rows elsewhere in this report as implying full scenario-level test literalism.

SUGGESTION:
- Consider one additional unit test on group.service.js's member-projection path with a placeholder fixture, purely to close the literal "Member Identity Never Renders Blank" scenario at its named seam (currently proven only transitively through ADR-1's untouched-projection argument).
- Consider a single explicit unit test for login with a null email and login with an empty-string email, to close the "NULL or empty email is rejected" scenario literally, even though Prisma's findUnique-by-null-email semantics already make this safe by construction.

## Verdict

PASS — 166/166 backend tests and 52/52 frontend tests pass; all 46 tasks are genuinely implemented (spot-checked against source, not just checked off); all 9 ADRs shipped exactly as designed, including the two explicitly-flagged "do not narrow this later" decisions (ADR-8's resetPassword override, ADR-9's no-placeholder-narrowing); both previously-flagged test-history questions (one deleted test, one renamed test) check out as honest, non-coverage-losing changes; and all listed pre-accepted risks remain exactly as scoped, with no new ones introduced. The only WARNING-level findings are test-literalism gaps on four already-correct-by-construction scenarios — recommended as SUGGESTION-level follow-up, not blocking.
