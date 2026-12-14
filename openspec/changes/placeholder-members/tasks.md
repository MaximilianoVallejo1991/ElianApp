# Tasks: Placeholder Members (Slice 1 — Backend)

Strict TDD. Runner: `pnpm --filter backend test && pnpm --filter frontend test`. Frontend UI is OUT OF SCOPE — no frontend tasks below. ADR numbers reference `design.md`.

## Review Workload Forecast

| Field | Value |
|---|---|
| Estimated changed lines | 600-750 (design estimate; confirmed by file-level breakdown below) |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | PR1 → PR2, PR3 (parallel-safe after PR1) → PR4 (fully independent) |
| Delivery strategy | ask-on-risk |
| Chain strategy | **`feature-branch-chain`** — chosen by user for coordinated rollback across all 4 PRs. `stacked-to-main` was the phase recommendation (each PR is independently shippable per design.md); PR4 in particular has no dependency on PR1 and pays a small cost for chain consistency. |

```text
Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: feature-branch-chain
400-line budget risk: High
```

### Suggested Work Units

| PR | Content | Base | Verification | Rollback |
|---|---|---|---|---|
| 1 | Schema+migration, ADR-8 guards (+override), **both** `findUnique→findFirst` fixes (`auth.service.js:39`, `membership.service.js:71`), mock harness | main | `auth.service.test.js`, `password.test.js`, membership invite-slice test, `prisma migrate dev` | Revert 2 services+mock; migration safe — zero placeholders exist yet |
| 2 | `addPlaceholder`, `renamePlaceholder`, removal coverage, new endpoints/schemas | PR1 | `membership.service.test.js` full suite | Revert controller/routes/schemas/service adds; orphan placeholders harmless (no claim path) |
| 3 | Claim issue+consume (`generateClaimLink`/`validateClaimToken`/`consumeClaimToken`) | PR1 (schema only; independent of PR2's code, needs a placeholder fixture in tests) | `invite.service.test.js`, `claim-concurrency.test.js` | Revert invite service/controller/claim.routes/index.js mount; claims go inert |
| 4 | Payment owner bypass (ADR-9) | main | extended `payment-concurrency.test.js` | Revert 2-line conditional |

**Sequencing correction vs. design.md's file table**: `membership.service.js:71`'s `findFirst` fix MUST ship in **PR1**, not PR2. Once the migration lands, `nickName` is no longer a full unique key, so Prisma's generated client drops it from `findUnique`'s where-unique-input — deferring this breaks the build the instant PR1 merges.

---

## Phase 0 — Spike (blocking, before any schema edit)

- [x] 0.1 Verify `@@unique([nickName], where: { email: { not: null } })` is accepted by `prisma format`/`migrate dev --create-only` on the nullable `email` column. Prior art: `Period_groupId_key` already uses this mechanism on `isCurrent` (boolean) — confirm the `IS NOT NULL` predicate generates equivalently. If rejected, hand-write `CREATE UNIQUE INDEX "User_nickName_credentialed_key" ON "User"("nickName") WHERE "email" IS NOT NULL;` in the migration instead.
  - VERDICT: ACCEPTED. `prisma validate`/`prisma format` pass; the generated migration SQL (via `prisma migrate diff` against a local shadow database, since `migrate dev` refuses non-interactive shells) confirms Postgres emits `CREATE UNIQUE INDEX "User_nickName_key" ON "User"("nickName") WHERE ("email" IS NOT NULL);` — the predicate generates equivalently to `Period_groupId_key`. Migration applied locally.
  - CORRECTION to design's stated premise: `nickName` is NOT dropped from the generated `UserWhereUniqueInput` type once the index is partial (same as `Period.groupId`, which also stays in `PeriodWhereUniqueInput`) — Prisma 7.8 with `partialIndexes` keeps partial-unique fields in the where-unique-input. The build does not literally break. The `findUnique`→`findFirst` conversions remain mandatory anyway for a different, more serious reason: `findUnique({ where: { nickName } })` has no knowledge of the partial predicate and can silently resolve to whichever row Postgres returns when a placeholder and a real account share a nickName — a correctness/security defect on two paths that are both effectively authorization-adjacent (register's uniqueness check, inviteMember's target resolution).

## Phase 1 (PR1) — Schema, auth guards, nickName lookup fix, harness

- [x] 1.1 Extend `src/lib/__mocks__/prisma.js`: add `user: { findUnique, findFirst, create, update, updateMany }`; add `groupMember: { create, update, count }` next to existing `findUnique`/`findMany`.
- [x] 1.2 `prisma/schema.prisma`: `hashedPassword` → `String?`; add `claimToken String? @unique`, `claimExpires DateTime?`; replace global `nickName @unique` with the partial index from 0.1. New migration with a header comment: rollback safe only while zero credential-less rows exist; once a placeholder carries expense history the migration is effectively one-way (`Expense.payer` has no `onDelete`; no password to back-fill). No separate runbook exists in this repo — the migration header is the record.
  - Migration `20261213150000_placeholder_members_schema` generated and applied locally against `splitwise-db` (Docker confirmed up); `prisma generate` re-run afterward.
- [x] 1.3 [RED] `src/utils/__tests__/password.test.js`: `comparePassword(plain, null)` → `false`, no throw.
- [x] 1.4 [GREEN] `utils/password.js`: `comparePassword` — `if (!hash) return false;` guard.
- [x] 1.5 [RED] `src/services/__tests__/auth.service.test.js` (new): `login` with `hashedPassword: null` → `INVALID_CREDENTIALS` 401, identical to unknown-email; `comparePassword` never called.
- [x] 1.6 [GREEN] `auth.service.js:79` login — `if (!user || !user.hashedPassword)` before `comparePassword`.
- [x] 1.7 [RED] add: `generateResetToken` on a credential-less row → `null`, identical to unknown email.
- [x] 1.8 [GREEN] `auth.service.js:110` — `if (!user || !user.hashedPassword) return null;` (security-critical per ADR-8).
- [x] 1.9 [RED] document: a credential-less row can never hold a valid `passwordResetToken` (reachability proof, post-1.8) — captured as a comment on 1.7/1.8's `generateResetToken — credential-less guard` test, not a standalone test block.
- [x] 1.10 [GREEN — orchestrator override of ADR-8] `auth.service.js:143` `resetPassword` — add an explicit `if (!user.hashedPassword) throw new AppError('INVALID_TOKEN', 400, ...)` guard even though 1.8 makes it unreachable. Defense in depth costs one `if`; a reachability proof is only as durable as the next refactor. 1.9's reachability reasoning backs up this guard as a comment on the surviving test, not as a separate test case.
- [x] 1.11 [RED] add: `register`'s nickName check never resolves an existing placeholder (a real account CAN reuse a placeholder's nickName); two real accounts still collide (`NICKNAME_EXISTS`).
- [x] 1.12 [GREEN] `auth.service.js:39`: `findUnique({nickName})` → `findFirst({ where: { nickName, email: { not: null } } })`.
- [x] 1.13 [RED] `src/services/__tests__/membership.service.test.js` (new, invite-slice): `inviteMember`'s nickName lookup never resolves an unclaimed placeholder — authorization path.
- [x] 1.14 [GREEN] `membership.service.js:71`: same `findUnique→findFirst` conversion (see sequencing correction above).

## Phase 2 (PR2) — Placeholder creation, rename, removal

- [x] 2.1 [RED] add to `membership.service.test.js`: `addPlaceholder(groupId, { nickName }, ownerId)` — 403 non-owner; creates `User{email:null, hashedPassword:null}`; membership `ACTIVE` immediately; `GROUP_FULL` 400 at 10; rejects empty `nickName`.
- [x] 2.2 [GREEN] `membership.service.js`: implement `addPlaceholder` (reuse `countCurrentMembers`, ADR-5; `$transaction` user.create+groupMember.create).
- [x] 2.3 [RED→confirmed-GREEN] add: nickName collision matrix — two placeholders may share; placeholder may share with a real account; two real accounts may not.
  - VERDICT: the third leg ("two real accounts may not") never applies to `addPlaceholder` — it only ever creates `email: null` rows, which the partial unique index (ADR-1) never governs. design.md's own test-seam row for `addPlaceholder` (line 323, "Must prove") lists only "nickName required and non-empty" — no collision guard. So 2.3's tests pass immediately against 2.2's implementation with ZERO additional validation code (mirrors task 2.8's "confirm passes with zero code change" pattern). The `findFirst({nickName, email:{not:null}})` collision check referenced for PR2 was implemented on `renamePlaceholder` instead (task 2.6), per ADR-7's guard table ("validated against credentialed rows") — that function DOES need it, since the owner can deliberately reassign a name to collide with a real account's handle. See `membership.service.test.js`'s "nickName collision matrix" describe block for the full reasoning.
- [x] 2.4 [GREEN] `addPlaceholder` nickName validation — see 2.3 verdict: no `findFirst` call added to `addPlaceholder` (deliberately), only the non-empty guard from 2.2.
- [x] 2.5 [RED] add: `renamePlaceholder(groupId, targetUserId, nickName, requesterId)` — owner-only; 404 wrong-group `targetUserId`; `FORBIDDEN` once claimed.
- [x] 2.6 [GREEN] implement `renamePlaceholder` per ADR-7 guards (owner-only, group-scoped 404, claimed-row FORBIDDEN, non-empty nickName, `NICKNAME_EXISTS` against credentialed rows).
- [x] 2.7 [RED] add: `removeMember` on a placeholder — `REMOVED`, `User` row/history untouched; assert `Group.ownerId` never resolves to a placeholder (owner-never-placeholder invariant).
- [x] 2.8 Confirm 2.7 passes with zero code change (`removeMember` reused verbatim, ADR-6) — test-only task. CONFIRMED.
- [x] 2.9 `membership.controller.js` + `membership.routes.js`: add owner-protected `POST /groups/:groupId/members/placeholder` and `PATCH /groups/:groupId/members/:userId/name`.
- [x] 2.10 `src/schemas/group.schemas.js`: `addPlaceholderSchema`/`renamePlaceholderSchema` (`{ nickName: non-empty string }`); wire via `validate()`.

### Review-discovered addition to PR2 — within-group display-name uniqueness

- [x] 2.11 [RED] CORRECTION to the 2.3/2.4 verdict above: that verdict only
  ruled out the DB-level partial unique index firing for `addPlaceholder`
  (correct — it never does, by design). It did not address the separate
  product-level question: within ONE group, two active members sharing a
  display name are indistinguishable in the expense payer picker and
  balance views ("Carlos owes 500" / "Carlos owes 300" with no way to tell
  them apart). A fresh review flagged this as an unstated usability gap.
  Added tests to `membership.service.test.js`: `addPlaceholder` rejects a
  duplicate name of an existing active PLACEHOLDER in the same group;
  rejects a duplicate name of an existing active CREDENTIALED member in
  the same group; succeeds for the same name reused in a DIFFERENT group
  (cross-group repetition explicitly preserved — this is the entire
  reason ADR-1 chose a partial index); succeeds when the only same-named
  member of the group is REMOVED (outside the ACTIVE/PENDING set).
  `renamePlaceholder` rejects renaming to a name already used by another
  active member of the same group (widened from the old credentialed-only
  check); still allows renaming to a brand-new unused name; does not
  falsely self-collide when renaming a placeholder to the name it already
  has.
- [x] 2.12 [GREEN] `membership.service.js`: added `isNicknameTakenInGroup(groupId, nickName, excludeUserId?)` — queries `groupMember.findFirst` joined through `user.nickName`, scoped to `groupId`, using the SAME status set as `countCurrentMembers` (`ACTIVE`, `PENDING`) so "counts toward the cap" and "blocks a duplicate name" stay consistent. Called from `addPlaceholder` (new `NICKNAME_EXISTS` 400 guard) and `renamePlaceholder` (replaces the old global `user.findFirst({nickName, email:{not:null}})` check, which only ever caught the credentialed-collision leg and missed placeholder-vs-placeholder collisions in the same group — superseded, not kept alongside). `excludeUserId` is passed as `targetUserId` in `renamePlaceholder` so a member renamed to its own current name never self-collides. `src/lib/__mocks__/prisma.js` gained `groupMember.findFirst`.

## Phase 3 (PR3) — Claim issue + consume

- [x] 3.1 [RED] `src/services/__tests__/invite.service.test.js` (new): `generateClaimLink` — owner-only; stores `sha256(rawToken)`; raw token returned once; `claimExpires` = +24h.
- [x] 3.2 [GREEN] implement `generateClaimLink` (shape from `generateInviteLink`, storage from reset — ADR-4).
- [x] 3.3 [RED] add: `validateClaimToken` — unknown/expired → `INVALID_TOKEN`/`TOKEN_EXPIRED`; valid → bound placeholder info.
- [x] 3.4 [GREEN] implement `validateClaimToken`.
- [x] 3.5 [RED] add: `consumeClaimToken` happy path — credentials set on the SAME `User.id`; token cleared; `EMAIL_EXISTS`/`NICKNAME_EXISTS` rejected before any write.
  - WIDENED beyond the original wording (a fresh read of the PR2 within-group uniqueness rule applies here too, task-list correction): `NICKNAME_EXISTS` is checked at BOTH doors — (1) global, against the credentialed-only partial unique index's set, and (2) within the claimer's own group via `isNicknameTakenInGroup` (exported from `membership.service.js`), with the claimer's own id passed as `excludeUserId` so claiming under one's own current name never self-collides. Added dedicated tests for both doors plus the self-exclusion case.
- [x] 3.6 [GREEN] implement `consumeClaimToken` validations-then-write.
- [x] 3.7 [RED] `src/services/__tests__/claim-concurrency.test.js` (new, mirrors `payment-concurrency.test.js` structure+disclaimer): second concurrent consume on the same token → `ALREADY_CLAIMED` 409, first success unaffected.
  - VERDICT: passed immediately against 3.6's implementation (`assertAtomicTransition` was already wired in during 3.6, mirroring the 2.3/2.8 "confirm passes with zero code change" pattern) — see 3.8.
- [x] 3.8 [GREEN] wrap the write in `assertAtomicTransition(tx.user, {where:{id, claimToken:hash, email:null}, ...errorCode:'ALREADY_CLAIMED'})` inside `$transaction`.
  - CONFIRMED, zero additional code — already implemented as part of 3.6.
- [x] 3.9 [RED] add: expired `claimExpires` → `TOKEN_EXPIRED` 410, no credentials changed.
  - VERDICT: passed immediately against 3.6's implementation (the expiry check is shared with `validateClaimToken`'s guard, written during 3.4/3.6) — zero additional code.
- [x] 3.10 [GREEN] expiry check before the transaction.
  - CONFIRMED, zero additional code — already implemented as part of 3.6.
- [x] 3.11 [RED] add: `ACTIVE` placeholder claims successfully at a full (10-member) group; `REMOVED` placeholder's claim re-checks the cap and fails `GROUP_FULL`.
- [x] 3.12 [GREEN] skip cap check for `ACTIVE`; gate cap-check+reactivate on `REMOVED` (ADR-5 consequence).
- [x] 3.13 New `src/routes/claim.routes.js`: `POST /groups/:groupId/members/:userId/claim-link` (owner) + `GET`/`POST /claims/:token` (public). Add `generateClaim`/`validateClaim`/`consumeClaim` to `invite.controller.js`. Mount `claimRoutes` twice in `src/index.js` (`/claims` top-level + `/groups/:groupId`), mirroring `invite.routes.js`'s dual mount.
  - ADDED (interpretive call, not in the original task wording): `generateClaimLink` also scopes `targetUserId` to a membership in `groupId` (404 `NOT_FOUND` if absent) — the same authorization-boundary reasoning as `renamePlaceholder` (`targetUserId` is untrusted URL input). Without it, an owner could mint a claim link for a user outside their own group.
- [x] 3.14 `src/schemas/auth.schemas.js`: `consumeClaimSchema` (`email`, `password` min 6, `nickName` per `registerSchema`).

## Phase 4 (PR4) — Payment owner bypass (independent of 1-3)

- [x] 4.1 [RED] extend `payment-concurrency.test.js` (or new `payment.service.test.js`): owner accepts on behalf of a credentialed member AND a placeholder; non-owner/non-receiver still 403; concurrent accept still one `ACCEPTED`+one `NOT_PENDING` 409.
  - New `src/services/__tests__/payment.service.test.js` covers the owner-bypass credentialed/placeholder/still-403 cases for both `acceptPayment` and `rejectPayment`. Extended `payment-concurrency.test.js` with a new describe block (`owner bypass introduces no new race (ADR-9)`) mirroring the existing receiver-vs-receiver race test, with one caller as the owner.
- [x] 4.2 [GREEN] `payment.service.js:288`: `if (payment.toUserId !== userId && payment.group.ownerId !== userId)`.
- [x] 4.3 [RED] same three cases for `rejectPayment`.
- [x] 4.4 [GREEN] `payment.service.js:357`: identical bypass condition (ADR-9 — zero new queries, `group.ownerId` already selected).
  - Both conditionals carry a code comment pointing at ADR-9 and stating the bypass is deliberate and not limited to placeholders, so it is not "fixed" later. Backend: 15 test files / 163 tests passing (was 14/155), +8 tests, zero regressions. Frontend: 4 files / 52 tests, unchanged.
