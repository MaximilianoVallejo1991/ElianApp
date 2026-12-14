# Proposal: Placeholder Members (credential-less participants)

## Intent

Two real situations break expense splitting today. (1) One friend pays for everything and expects transfers back. (2) Some participants will never register — an elderly relative uncomfortable with technology, or people who find signing up for one outing not worth it. The owner needs to add those people **by name only** so expenses divide across everyone, and any of them must later be able to claim real access **without losing history**.

**Chosen model**: a placeholder is a real `User` row **without credentials** (`email = NULL`, no password). It cannot log in because login resolves users by email (`auth.service.js:79`) and NULL matches nothing. Claiming attaches a real email + self-chosen password to **the same row** — the identity never changes, it only gains credentials. No FK rewrite, no data migration.

## Scope

### In Scope (slice 1 — backend only)

- Prisma migration making `hashedPassword` nullable (`schema.prisma:40` — the only real blocker; `email` is already `String? @unique` at `:39`).
- Owner-only "add member by name" creating a placeholder `User` + `GroupMember`.
- Single-use claim token bound to one specific placeholder; claimer sets their own credentials.
- Owner bypass on `acceptPayment` / `rejectPayment` (`payment.service.js:289`).
- Placeholder display name, so member projections do not render blank.
- Tests (strict TDD, vitest).

### Out of Scope

- Frontend UI (slice 2).
- Login rate limiting — pre-existing gap, **follow-up risk**, not this change.
- Any admin-visible password, credential, or reset panel.
- Synthetic email generation.
- Merging a placeholder with an already-existing separate real account.
- On-behalf expense creation — **no change needed**: `createExpense` (`expense.service.js:189`) validates only that requester and `payerId` are ACTIVE members (`:198-213`); it never checks requester === payer.

## Capabilities

### New Capabilities

- `placeholder-members`: creating credential-less members and claiming them via single-use token.

### Modified Capabilities

- `user-auth`: registration/login/reset must tolerate credential-less rows; claim is a new path that sets credentials on an existing identity.
- `payment-acceptance`: group owner may accept/reject on behalf of **any** member.
- `group-membership`: owner adds a member without an invite; claim becomes a third token outcome alongside create/reactivate.
- `group-management`: member projections must render a placeholder with no email.

## Approach

`consumeInviteToken` (`invite.service.js:106`) already has the right shape — validate token → enforce `MAX_GROUP_MEMBERS` → create-or-reactivate. The claim adds a third case. Owner bypass follows the existing bypass convention (`expense.service.js:602,876`; `payment.service.js:245`; `membership.service.js:52,222,383,435`; `closure.service.js:32`; `invite.service.js:34`; `group.service.js:209,247`).

**Claim tokens MUST be single-use.** Existing invite tokens are deliberately multi-use for 7 days (`invite.service.js:168-178`). Reusing that mechanism as-is would be a security defect: a second holder of the link could seize Carlos's financial identity.

## Decisions Already Made (with consequences)

| Decision | Consequence (stated deliberately) |
|---|---|
| Owner can accept/reject payments for **any** member, always — not only placeholders | **Weakens the accept/reject handshake.** The owner can unilaterally mark a payment as received for a member who has a real account and might disagree. Accepted knowingly: high mutual trust, and the admin does all data entry anyway. Do not silently narrow this to placeholders. |
| Claim token is single-use, bound to one placeholder | Diverges from the multi-use invite token; needs its own code path, not a reuse. |
| Credentials chosen by the claimer | Admin never sees, sets, or resets them. |
| Slice 1 is backend + migration + tests | Placeholders exist and are claimable before any UI ships. |

**No new race condition** from the owner bypass: accept/reject already run `assertAtomicTransition` inside a transaction guarded on `status: 'PENDING'` (`payment.service.js:303-309`). A concurrent second accepter gets a clean `NOT_PENDING` 409. Nobody should "fix" a race that is already handled.

## Rejected Alternative: synthetic users (`name@groupname.com` + 6-digit admin-readable password)

| Reason | Evidence |
|---|---|
| Fake domains may be real mailboxes owned by strangers | App sends real email (Resend in `DEPLOY.md`; live reset at `auth.service.js:110`) |
| Same person in two groups becomes two accounts, split history, no merge path | `User.email` is `@unique` (`schema.prisma:39`) |
| An admin who can READ a member's password destroys the audit meaning of `createdById` / `payerId` | Both already drive authorization (`expense.service.js:602`, `:922`) |
| 6-digit numeric password = 10^6 combinations, brute-forceable | **No rate limiting anywhere** in the backend (verified: no `rateLimit`/`express-rate` match in `apps/backend/src` or `package.json`) |
| Strictly more work and worse | Needs email generation, collision handling, password panel, reset flow — plus an eventual merge migration anyway |

Decisive contrast: with synthetic users the ghost and the real person are **two rows**, so unifying them requires rewriting `Expense.payerId`, `ExpenseSplit.userId`, `Payment.fromUserId`/`toUserId`, and `ExpenseItem.userId`. The chosen model rewrites nothing.

## Affected Areas

| Area | Impact | Description |
|---|---|---|
| `apps/backend/prisma/schema.prisma` | Modified | `hashedPassword` → nullable + migration |
| `apps/backend/src/services/invite.service.js` | Modified | Single-use claim token issue + consume |
| `apps/backend/src/services/membership.service.js` | Modified | Owner adds placeholder by name |
| `apps/backend/src/services/payment.service.js` | Modified | Owner bypass on accept/reject (`:289`) |
| `apps/backend/src/services/auth.service.js` | Modified | Tolerate NULL `hashedPassword`; claim sets credentials |
| `apps/backend/src/services/group.service.js`, `period.service.js` | Modified | Member projections currently select `{ id, email, nickName }` |

## Open Design Questions (for sdd-design — do not resolve here)

1. Do placeholders count toward `MAX_GROUP_MEMBERS = 10` (`invite.service.js:5`)?
2. What happens when the owner removes or renames a placeholder that already carries expense history?
3. **New finding**: `nickName` is globally `@unique` (`schema.prisma:37`) and every member-facing query projects `{ id, email, nickName }` (e.g. `group.service.js:109-173`, `payment.service.js:143-394`, `period.service.js:152-400`). A placeholder with no email and no nickName renders blank, but a placeholder named "Carlos" cannot reuse `nickName` across two groups. Design must pick where the display name lives.

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Nullable `hashedPassword` lets a credential-less row slip into an auth path | Med | Login is email-keyed and NULL-safe by construction; add explicit guards + tests on login/reset |
| Claim token leaked → identity takeover | Med | Single-use, bound to one placeholder, short expiry |
| Owner bypass abused on real accounts | Accepted | Deliberate product decision; audit fields still record the actor |
| No login rate limiting | High (pre-existing) | Out of scope; tracked as follow-up |
| Placeholders render blank in group/payment/period views | High | Resolve open question 3 in design before apply |

**Delivery risk assessment (ask-on-risk)**: **Medium-High** — schema migration + auth + payments. Requires explicit user go-ahead before PR.

## Rollback Plan

1. Revert the Prisma migration (`hashedPassword` back to required) — **only safe while no placeholder row exists**; otherwise backfill or delete placeholder rows first.
2. Revert service changes; claim tokens become inert.
3. Placeholder `User` rows with expense history must be resolved manually before the column is restored — call this out in the migration notes.

## Success Criteria

- [ ] Owner adds a participant by name only; no email, no password, no invite.
- [ ] Expenses divide across placeholders; payments toward them can be accepted by the owner.
- [ ] A placeholder claims access with self-chosen credentials and retains all prior history on the same `User.id`.
- [ ] A claim token cannot be used twice.
- [ ] Placeholders never authenticate.
- [ ] `pnpm --filter backend test` passes.
