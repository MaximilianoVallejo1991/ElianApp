# Design: Placeholder Members

A placeholder is a real `User` row with no credentials. This document decides **where its display name lives**, **whether it consumes a member slot**, **what happens when it is removed or renamed**, and **how a credential-less row is kept out of every auth path**. Three open questions from the proposal are answered here with the alternatives left visible so they can be overridden at review.

## Quick path

1. **Display name** → keep `User.nickName` as the one display field for everyone; narrow its unique index to credentialed rows only (**ADR-1**). **Zero projection sites change.**
2. **Member cap** → placeholders count, by doing nothing; the cap check is already status-based (**ADR-5**).
3. **Remove / rename** → reuse `removeMember`'s existing `REMOVED` soft-delete; rename is owner-only and allowed only while the row is credential-less (**ADR-6**, **ADR-7**).
4. **Auth** → three explicit fail-closed guards: `login`, `generateResetToken`, `comparePassword` (**ADR-8**).
5. **Claim** → shape copied from the invite flow, storage copied from the reset flow, single-use enforced by `assertAtomicTransition` (**ADR-3**, **ADR-4**).

**Blast radius for slice 1: 12 files, 0 of the 53 member-projection sites.**

---

## Open question 1 — where the display name lives

### The constraint nobody can design around

The display field is not a free choice, because it is already a **published wire contract**. The frontend reads `user.nickName` in **46 places across 10 files** (`GroupDetailPage.jsx` x16, `utils/settlements.js` x5, `RegisterPage.jsx` x5, `AuthContext.jsx`, `api.js`, `ExpenseForm.jsx`, `PaymentForm.jsx`, `MemberManagementPanel.jsx`, `GroupsPage.jsx`). Slice 1 is backend-only by decision. **Any option that stops populating `nickName`, or that moves the display value to a new field name, renders every placeholder blank in the shipped UI until slice 2 ships.** That is not a style preference — it is the proposal's own success criterion ("member projections do not render blank") failing.

So the real question is narrower than it looks: *what is preventing `nickName` from holding "Mamá" twice?* Exactly one thing — the **global** `@unique` at `schema.prisma:37`.

### Verified facts

| Fact | Evidence |
|---|---|
| `nickName String? @unique` — global uniqueness | `schema.prisma:37` |
| 53 projection sites select `nickName: true` across 7 service files | `expense` 25, `payment` 8, `group` 7, `period` 7, `membership` 3, `auth` 2, `balance` 1 |
| **49 of those 53 are the byte-identical string** `select: { id: true, email: true, nickName: true }` | `expense` 25, `payment` 8, `group` 7, `period` 6, `membership` 3 |
| `User.name` / `User.lastName` exist but are never projected | `schema.prisma:35-36`; only `name: true` selects are `Group.name` |
| The schema **already uses partial indexes** | `previewFeatures = ["partialIndexes"]` (`:3`) and `@@unique([groupId], where: { isCurrent: true })` (`:96`) |
| A partial unique key is read with `findFirst`, not `findUnique` | `period.service.js:18` — `findFirst({ where: { groupId, isCurrent: true } })` |
| `nickName` is looked up as a unique key in exactly 2 places | `auth.service.js:39`, `membership.service.js:69-71` |

That fifth row is the one that changes the answer. **Scoped uniqueness is an established pattern in this schema, not a new idea.**

### Options

| | Where the name lives | Two "Mamá"s work? | Projection sites to edit | Frontend change needed in slice 1 | New rollback hazard |
|---|---|---|---|---|---|
| **A** | `User.name`, resolved `nickName ?? name` | Yes (`name` not unique) | **49+** (add `name: true`) **plus a resolution layer** | Yes, unless server rewrites `nickName` | No |
| **B** | `GroupMember.displayName` | Yes, natively per-group | **49+ plus a group-scoped decoration layer** | Yes | No |
| **C** | `nickName`, uniqueness dropped entirely | Yes | 0 | No | **Yes — severe** |
| **D ✅** | `nickName`, unique **only where `email IS NOT NULL`** | Yes | **0** | **No** | Shares the migration's existing one |

### Recommendation: **D — partial unique index on `nickName`, scoped to credentialed rows**

```prisma
model User {
  nickName String?
  // Handle uniqueness applies to real accounts only. Placeholders
  // (email IS NULL) are owner-assigned labels — two groups may each
  // have a "Mamá" without colliding.
  @@unique([nickName], where: { email: { not: null } })
}
```

**The display rule, in full, for both kinds of row:**

> **The display name is `User.nickName`. There is no second field, no fallback, and no branch.**

That is one rule in the strictest sense available — not "one rule with a coalesce". A placeholder gets its `nickName` written at creation (`addPlaceholder` requires it, non-empty). A real account gets its `nickName` at registration. A claimed placeholder gets the claimer's chosen `nickName`. Every read path already returns it correctly, today, with no code change.

**Why D over A.** A is the option most people reach for, and it is defensible — `User.name` exists and is free. But A pays for a *new* resolution rule with work at **two** layers. The select half is mechanical (49 identical strings → one shared `memberSelect`). The coalesce half is not: `nickName ?? name` cannot be expressed in a Prisma `select`, and the 49 sites are nested inside composite shapes — `expense.splits[].user`, `expense.payer`, `expense.createdBy`, `expense.items[].user`, `payment.fromUser`, `payment.toUser`, `member.user`. Resolving in JS means a deep shape-aware walk at every read endpoint, or 49 hand-written maps. A Prisma client **result extension** would collapse that to one `compute`, and under a different test harness it would be my answer — but see **ADR-2**: the service tests replace the client with a plain object (`src/lib/__mocks__/prisma.js`), so an extension defined in `lib/prisma.js` is invisible to every unit test. A computed field we cannot test is worse than no computed field. A survives as the fallback if D's index proves unworkable; it is not better.

**Why D over B.** B is architecturally the most *correct*-sounding — per-group labels, real accounts' global handles untouched. It solves a problem this data model does not have. Each group creates its **own** placeholder row; group Y cannot reference group X's placeholder and must not be able to (cross-group leak). So "the same human, two labels" never occurs for placeholders, and for real accounts letting a group relabel someone is a feature nobody asked for. Worse, `Expense.payer` is a `User` relation with no group in scope, so the per-group label is unreachable from 49 of the 53 selects without a group-scoped decoration pass at every read. B buys an unused capability at the highest implementation cost. Rejected on YAGNI, not on correctness. Note the distinction the proposal asked for: adding `GroupMember.displayName` would be a *display* column, not an identity change, so it would not violate settled decision 3 — it is rejected on cost and need, not on legality.

**Why D over C.** C removes uniqueness entirely and is nearly free to implement, but it destroys the handle semantics `inviteMember` depends on — "invite by nickName" (`membership.service.js:69`) stops being well defined the moment two accounts can both be "carlos", and that path resolves *who gets access to financial data*. C's rollback is also the worst of the four: restoring a full unique index requires de-duplicating nickNames across all real accounts, a data-loss-adjacent operation. D keeps the handle unique exactly where it functions as a handle.

### What D costs — stated plainly

| Cost | Detail | Mitigation |
|---|---|---|
| `findUnique({ where: { nickName } })` stops being a valid key | 2 sites: `auth.service.js:39`, `membership.service.js:71` | → `findFirst({ where: { nickName, email: { not: null } } })`. This is *more* correct: inviting by nickName must never resolve a stranger's placeholder. Follows `period.service.js:18`. |
| Preview-feature dependency | `partialIndexes` is preview — but already load-bearing at `:96` | If the generator rejects `@@unique(..., where:)` on a nullable column, hand-write `CREATE UNIQUE INDEX "User_nickName_key" ON "User"("nickName") WHERE "email" IS NOT NULL;` in the migration. Prisma migrations are plain SQL. |
| Claim moves a row **into** the unique set | A placeholder "Mamá" claiming while an account "Mamá" exists → P2002 mid-claim | Claim **requires** a `nickName`, validated against credentialed rows first, returning `NICKNAME_EXISTS` exactly as `register` does (`auth.service.js:39-42`). See **ADR-4**. |
| Dropping the full index is one-way while placeholders exist | Same operational constraint as `hashedPassword NOT NULL` | **Unified rollback rule** — see Migration. D adds no *new* class of hazard. |
| `nickName` now means two things | "handle" for accounts, "label" for placeholders | Accepted. It is already the field the entire app treats as "the name to show". |
| Two placeholders named "Mamá" in the *same* group | Indistinguishable in the UI | True of A and B as well. Not a differentiator. Owner's problem to name them distinctly. |

### The 53-call-site decision — **do not touch them**

The user asked for an explicit argument here, so: **edit zero of the 53, and do not introduce a centralized `memberSelect` in this change.**

Under D the projections are already correct. A centralized selector would be a 49-site, 5-file refactor with **zero behavioral effect**, landing inside a PR that also carries a schema migration, an auth change, and a payments change. Mixing a wide no-op refactor into a medium-high-risk change is how a reviewer loses the ability to tell which diff hunk is the risky one. The ponytail rule applies literally: the smallest change that fully solves the task.

Being honest about what that leaves on the table: the drift class survives. 49 duplicated projections mean the next field added to the member view must be added 49 times, and one missed site is a silently blank value. That is real debt. It is just not *this* change's debt, and D is the only one of the four options under which the debt is not forced open.

**Trigger for doing it later:** the moment any change needs to add a field to the member projection, land `src/lib/selects.js` exporting `memberSelect` as a standalone, behavior-free PR *first*. That refactor is a single find-and-replace on one byte-identical string across 49 sites — mechanically verifiable with `rg -c "select: \{ id: true, email: true, nickName: true \}"` dropping to 0. It is cheap whenever it happens, and cheapest when it is alone in its own diff.

---

## Open question 2 — do placeholders count toward `MAX_GROUP_MEMBERS`?

**Yes. By writing no code.**

Both cap checks count `GroupMember` rows by **status**, not by user kind:

```js
// invite.service.js:120-125 and membership.service.js:13-20 — identical shape
prisma.groupMember.count({ where: { groupId, status: { in: ['ACTIVE', 'PENDING'] } } })
```

A placeholder is a `GroupMember` with `status: 'ACTIVE'`, so it is counted automatically.

**Why that is also the right answer, not merely the convenient one.** The cap bounds split and settlement complexity, not account count. `calculateGroupBalances` builds a pairwise owedTo/owedBy matrix — O(n²) in members (`balance.service.js:275-295`), and `utils/settlements.js` mirrors it on the client. A placeholder consumes exactly one split row, one balance row, and one settlement edge, identically to a real member. Excluding them would permit 10 real + 10 placeholders = 20 participants and double the matrix, defeating the cap's only purpose. Excluding them would also require **adding** a filter (`user: { email: { not: null } }`) to two call sites — more code for a worse outcome.

**Two consequences to implement:**

| Consequence | Behavior |
|---|---|
| A full group cannot gain a placeholder | `addPlaceholder` reuses `countCurrentMembers` and throws `GROUP_FULL` 400, with the same message shape as `inviteMember` (`membership.service.js:58-64`). |
| **The claim must NOT re-check the cap** | The claimer already occupies their slot — the row's `status` is unchanged by claiming. Re-running the `consumeInviteToken` cap check (`:120-127`) would reject the 10th member's own claim. This is the sharpest reason the claim is **not** a third branch inside `consumeInviteToken`: the two flows need opposite cap behavior. See **ADR-3**. |

---

## Open question 3 — removing and renaming a placeholder with history

### Removal: reuse `removeMember` unchanged

`removeMember` (`membership.service.js:215-253`) already does precisely the right thing and needs **no placeholder special case**:

- It sets `GroupMember.status = 'REMOVED'` and **never deletes the `User` row**.
- Every FK — `Expense.payerId`, `Expense.createdById`, `ExpenseSplit.userId`, `Payment.fromUserId`/`toUserId`, `ExpenseItem.userId` — stays intact.
- Balances recompute from expenses and payments (`balance.service.js:101-120`), not from membership, so **history survives removal completely**.

Three points worth nailing down:

| Point | Decision |
|---|---|
| `removeMember` refuses to remove the owner (`:226-232`) | Irrelevant, and provably so: `Group.ownerId` is set by the authenticated creator, and a placeholder can never authenticate. **Invariant: a placeholder is never `Group.ownerId`.** Assert it with a test rather than a runtime check. |
| Hard-delete a placeholder added by mistake? | **Not in slice 1.** With history, Postgres refuses anyway — `Expense.payer` is a required relation with no `onDelete`, i.e. `Restrict`. Without history, `REMOVED` is sufficient. The cost is an invisible orphan `User` row (no email, no login, removed membership). Accepted; noted as a follow-up only if it ever becomes visible. |
| `removeMember` does not block removing a member with debts, while `leaveGroup` does (`:299-352`) | **Pre-existing asymmetry. Out of scope — do not change it here.** Placeholders inherit it exactly as real members do. Recorded so a reviewer does not mistake it for a new gap. |

**Reactivation interaction:** a `REMOVED` placeholder that is later claimed is a legitimate case — the row keeps its history, the claim attaches credentials, and the claim reactivates the membership to `ACTIVE`. *This* is the one claim path where the cap check **must** run, because the row is not currently counted. Handle it the way `consumeInviteToken` already handles `REMOVED` (`:146-155`), and gate the cap check on `status === 'REMOVED'`.

### Rename: owner-only, and only while uncredentialed

New `renamePlaceholder(groupId, targetUserId, nickName, requesterId)` in `membership.service.js`:

| Guard | Why |
|---|---|
| `group.ownerId === requesterId` | Follows the house bypass convention (`:52`, `:222`, `:383`, `:435`). |
| `GroupMember` for `(groupId, targetUserId)` must exist | **The authorization boundary.** Without the `groupId` scope an owner could rename *any* placeholder in the database. `targetUserId` arrives from the URL and is untrusted. |
| `email IS NULL && hashedPassword IS NULL` → else `FORBIDDEN` | **The identity line.** The moment a row is claimed, the human owns their own name and the owner loses rename rights. An explicit check, not a convention. |
| Non-empty `nickName`, validated against credentialed rows | Keeps placeholder labels from shadowing a real handle; same `findFirst` predicate as everywhere else. |

**History impact: none, and that is the point.** Rename writes `User.nickName`; all history references `User.id`. Nothing migrates.

**The consequence, stated because it is a real tradeoff:** there is no name history. Rename "Mamá" → "Sofía" and a closed period from three months ago now reads "Sofía". For an expense splitter among friends that is the desired behavior — people want the current name. A per-expense name snapshot is the alternative and nobody asked for it. Recorded, not built.

**Related and deliberate:** claiming also changes the visible name, because the claimer picks their own `nickName` (**ADR-4**). The group's "Mamá" becomes "Sofía" at claim time. Correct — once you are a real person in the app, you own your name.

---

## Component map

```
POST /groups/:groupId/members/placeholder   ──► membership.addPlaceholder       [owner]
PATCH /groups/:groupId/members/:userId/name ──► membership.renamePlaceholder    [owner, uncredentialed only]
DELETE /groups/:groupId/members/:userId     ──► membership.removeMember         [unchanged]

POST /groups/:groupId/members/:userId/claim-link ──► invite.generateClaimLink   [owner]
GET  /claims/:token                              ──► invite.validateClaimToken  [public]
POST /claims/:token                              ──► invite.consumeClaimToken   [public, single-use]

POST /payments/:id/accept|reject            ──► payment.accept/rejectPayment    [receiver OR group owner]
```

Route shape deliberately does NOT mirror `invite.routes.js`. That file exports ONE router mounted at two prefixes, which makes the owner-protected route reachable with an undefined `:groupId` (an unhandled 500) and duplicates the public token routes under `/groups/:groupId`, where the `GET` is dead code and the `POST`'s auth requirement depends on sibling routers' mount order. Export TWO routers instead, each mounted exactly once: `groupClaimRoutes` (owner-protected issue, under `/groups/:groupId`) and `tokenClaimRoutes` (public validate + consume, under `/claims`).

### Data flow — create, claim, read

```
addPlaceholder(groupId, { nickName }, ownerId)
  └─ $transaction:
       user.create      { nickName, email: null, hashedPassword: null }
       groupMember.create { groupId, userId, status: 'ACTIVE', joinedAt: now }
     ──► counted by MAX_GROUP_MEMBERS from this instant

consumeClaimToken(rawToken, { email, password, nickName })
  └─ sha256(rawToken) ─► user.findFirst({ claimToken: hash })
     ├─ expiry check                      → TOKEN_EXPIRED 410
     ├─ email uniqueness                  → EMAIL_EXISTS 400
     ├─ nickName free among credentialed  → NICKNAME_EXISTS 400
     └─ $transaction:
          assertAtomicTransition(tx.user, {
            where: { id, claimToken: hash, email: null },   ← single-use + not-yet-claimed
            data:  { email, nickName, hashedPassword, claimToken: null, claimExpires: null },
            errorCode: 'ALREADY_CLAIMED',
          })
          if membership.status === 'REMOVED' → cap check, then reactivate to ACTIVE

read paths  ──► unchanged. All 53 projections already return the right nickName.
```

### Schema delta

```prisma
model User {
  nickName       String?
  email          String?  @unique
  hashedPassword String?            // was: String   (settled decision 2)

  claimToken     String?  @unique   // sha256 of the raw token — never the raw value
  claimExpires   DateTime?

  @@unique([nickName], where: { email: { not: null } })   // replaces the global @unique
}
```

`GroupMember` is untouched (settled decision 3). `claimToken`/`claimExpires` mirror both `Group.inviteToken`/`inviteExpires` (`:19-20`) and `User.passwordResetToken`/`passwordResetExpires` (`:42-43`) — two existing precedents for the same shape in this schema.

---

## Decisions

### ADR-1 — `nickName` with a credentialed-only partial unique index
**Decision.** `nickName` stays the single display field for every row. Replace the global `@unique` with `@@unique([nickName], where: { email: { not: null } })`.
**Rationale.** It is the only option that needs **zero** changes to the 53 projections and **zero** frontend changes in a backend-only slice, while still fixing the two-"Mamá" problem at its actual root — a unique index whose predicate is wrong — and preserving the handle uniqueness `inviteMember` depends on. Scoped uniqueness is already an established pattern here (`schema.prisma:3,96`; read via `findFirst` at `period.service.js:18`).
**Rejected.** **A** (`nickName ?? name`) — correct, but needs 49 select edits plus an untestable-or-deep resolution layer; kept as the fallback if the index proves unworkable. **B** (`GroupMember.displayName`) — solves per-group labelling, which this model never needs since each group owns its own placeholder rows; unreachable from `Expense.payer` without a group-scoped decoration pass. **C** (drop uniqueness) — breaks invite-by-nickName, an authorization path, and has the worst rollback.
**Consequence.** `nickName` carries two meanings. Two `findUnique` → `findFirst` conversions. Claim must validate `nickName` (ADR-4). Preview-feature dependency with a raw-SQL fallback. `User.name`/`lastName` stay dead columns.

### ADR-2 — no Prisma client extension for display resolution
**Decision.** Display resolution, if ever needed, lives in plain service-layer JS — never in a `$extends({ result: ... })` computed field.
**Rationale.** Every service test does `vi.mock('../../lib/prisma.js')` and receives the hand-written plain object at `src/lib/__mocks__/prisma.js`. An extension declared in `lib/prisma.js` is **absent from every unit test**, so the computed field would be exercised by nothing and could silently break. Under strict TDD, an untestable seam is disqualifying.
**Consequence.** Rules out the one mechanism that would have made option A cheap. Recorded so nobody reaches for it later without re-reading this.

### ADR-3 — the claim is a separate flow, not a third branch of `consumeInviteToken`
**Decision.** New `generateClaimLink` / `validateClaimToken` / `consumeClaimToken` in `invite.service.js`, copying the *shape* of `generateInviteLink` (`:27`) and `consumeInviteToken` (`:106`) without sharing their storage or their code path.
**Rationale.** Three hard incompatibilities, not stylistic preference: (1) the invite token is **group-scoped and multi-use for 7 days** by design (`:171-179`), the claim token is **user-scoped and single-use** — sharing it would let a second link-holder seize a financial identity (settled decision 4); (2) the invite flow **must** check the member cap, the claim flow **must not** for an `ACTIVE` member and **must** for a `REMOVED` one (open question 2); (3) the invite is keyed on `Group.inviteToken`, the claim on `User.claimToken`.
**Consequence.** Deliberate structural duplication between two similar-looking functions. Add a cross-reference comment at both so a future reader does not "DRY" them together.

### ADR-4 — claim token: invite's shape, reset's storage, `assertAtomicTransition`'s atomicity
**Decision.** Store `sha256(rawToken)` in `User.claimToken`, return the raw token once. `CLAIM_EXPIRY_MS = 24h`. Consume inside a transaction via `assertAtomicTransition(tx.user, { where: { id, claimToken: hash, email: null }, ... })`. The claim body **requires** `email`, `password`, and `nickName`.
**Rationale.** The proposal said to reuse `generateInviteLink`'s shape — right for the API, wrong for storage. The invite token is stored **raw** (`:44`); acceptable for a low-value multi-use link, unacceptable for an identity-takeover-grade credential. `generateResetToken` already establishes the house standard: hash on store, so a DB dump yields no usable tokens (`auth.service.js:118-128`). **Take the shape from invite, the storage from reset.** Single-use is enforced by the same primitive that already guards payment and closure transitions — `where: { email: null }` makes a second concurrent claim write 0 rows and lose with a clean 409, exactly as `acceptPayment` does (`payment.service.js:305-310`). Requiring `nickName` is not optional under ADR-1: claiming moves the row into the unique set, and an unvalidated carry-over `nickName` would raise a raw P2002 mid-claim. Requiring it unconditionally also means one code path instead of a keep-or-replace branch.
**Rationale for 24h, stated as the judgment call it is.** Reset is 1h (too short — the owner relays this link by WhatsApp), invite is 7 days (too long for a takeover-grade token). 24h is a chosen midpoint, not a derived one. Named constant, easy to tune.
**Consequence.** Claiming changes the member's visible name. Raw token is unrecoverable after issue — reissue replaces it. `prisma.user.updateMany` must be added to the test mock.

### ADR-5 — placeholders count toward `MAX_GROUP_MEMBERS` (no code)
**Decision.** Keep the status-based count. Placeholders are created `ACTIVE` and are therefore counted.
**Rationale.** The cap bounds the O(n²) balance/settlement matrix (`balance.service.js:275-295`), and a placeholder consumes identical split, balance, and settlement slots. Excluding them would need an added filter — more code, worse outcome.
**Consequence.** A 10-member group must remove someone before adding a placeholder. `consumeClaimToken` skips the cap check for `ACTIVE` rows and applies it only on `REMOVED` reactivation.

### ADR-6 — removal reuses `removeMember`'s `REMOVED` soft-delete verbatim
**Decision.** No placeholder-specific removal. No hard delete in slice 1.
**Rationale.** The existing path already preserves the `User` row and every FK, and balances derive from expenses/payments rather than membership — so history survives untouched. A placeholder can never be `Group.ownerId`, so the `CANNOT_REMOVE_OWNER` guard (`:226`) never fires. Hard deletion is blocked by `Restrict` on `Expense.payer` anyway.
**Consequence.** Orphan credential-less `User` rows accumulate for mistaken additions. Invisible (no email, no login, `REMOVED` membership). Accepted. The `removeMember`-vs-`leaveGroup` debt asymmetry is inherited unchanged and explicitly out of scope.

### ADR-7 — rename is owner-only and locked at claim
**Decision.** `renamePlaceholder(groupId, targetUserId, nickName, requesterId)`. Requires owner, requires a membership row in *that* group, requires `email IS NULL && hashedPassword IS NULL`.
**Rationale.** The placeholder cannot speak for itself, so the owner who created it is the only sensible author. The `groupId` scope is a genuine authorization boundary, not ceremony — `targetUserId` is untrusted URL input, and without the scope an owner could rename any placeholder in the system. The credential check is the identity line: after a claim, the human owns their name.
**Consequence.** No name history; renames retroactively relabel closed periods. Deliberate — current-name display is what friends-splitting-expenses want, and a per-expense name snapshot is unrequested.

### ADR-8 — three explicit fail-closed auth guards
**Decision.**

| Site | Guard | Result |
|---|---|---|
| `login` (`auth.service.js:79-88`) | `if (!user \|\| !user.hashedPassword)` **before** `comparePassword` | `INVALID_CREDENTIALS` 401 — the *same* code as a missing user |
| `generateResetToken` (`:110-116`) | `if (!user \|\| !user.hashedPassword)` | `return null` — the *same* response as an unknown email |
| `comparePassword` (`utils/password.js:22`) | `if (!hash) return false;` | shared chokepoint, defense in depth |
| `register` (`:39`) | `findUnique({nickName})` → `findFirst({ nickName, email: { not: null } })` | required by ADR-1 |

**Rationale.** `login` is email-keyed and `email IS NULL` matches nothing, so today the hole is theoretical — but "safe by construction" is exactly the property a future refactor silently deletes. The guards make it explicit. The reused error codes matter: a *different* code would turn the guard into a credential-less-row oracle. The `generateResetToken` guard is the security-critical one — **without it, if a placeholder ever acquires an email before gaining a password, password reset becomes an alternate claim path with no claim token at all**, bypassing ADR-4 entirely. The `comparePassword` guard follows the "fix it once in shared code" rule; `bcrypt.compare(plain, undefined)` behavior is not something to rely on.
**Deliberately not guarded: `resetPassword` (`:143-173`).** It is reachable only via a token that only `generateResetToken` can mint, and that function is now guarded — so the branch is unreachable, and an unreachable guard is untestable dead code. The protection is proven by a test asserting a credential-less row cannot obtain a reset token, not by a fourth `if`. **Flagged for override:** if belt-and-braces is preferred over reachability reasoning, it is a one-line addition.

### ADR-9 — payment owner bypass: two lines, no new query
**Decision.** In `acceptPayment` (`:288`) and `rejectPayment` (`:357`), change `if (payment.toUserId !== userId)` to also allow `payment.group.ownerId === userId`.
**Rationale.** `group: { select: { id, ownerId, balanceMode, status } }` is **already included** in both reads (`:273-275`, `:342-344`) — the bypass costs zero extra queries. Matches the house convention verbatim (`payment.service.js:244-247`, `expense.service.js:599-602`, `:876-878`). Per settled decision 5 this applies to **all** members, not only placeholders — do not silently narrow it.
**Consequence.** No new race: `assertAtomicTransition` already re-asserts `status: 'PENDING'` inside the transaction (`:305-310`), so a second accepter gets a clean `NOT_PENDING` 409. **Do not "fix" this.** The handshake is weakened by design; `createdById`/`payerId` still record the actor.

---

## Migration and rollback

**Forward** — one migration, three statements:

```sql
ALTER TABLE "User" ALTER COLUMN "hashedPassword" DROP NOT NULL;
ALTER TABLE "User" ADD COLUMN "claimToken" TEXT, ADD COLUMN "claimExpires" TIMESTAMP(3);
CREATE UNIQUE INDEX "User_claimToken_key" ON "User"("claimToken");

DROP INDEX "User_nickName_key";
CREATE UNIQUE INDEX "User_nickName_key"
  ON "User"("nickName") WHERE "email" IS NOT NULL;
```

Forward-safe on existing data: every current row has both an email and a password, so the new partial index admits exactly the rows the old one did. **Zero-risk forward, for data integrity.** This does not scope out availability: `DROP INDEX` plus a non-`CONCURRENTLY` `CREATE UNIQUE INDEX` inside one transaction takes a brief write-blocking lock on `User` while the index rebuilds — accepted as negligible at this table's current size. This migration also carries non-index DDL (`DROP INDEX`, `ADD COLUMN`, `ALTER COLUMN ... DROP NOT NULL`) that is better kept atomic; using `CONCURRENTLY` would mean isolating the index creation into its own migration file, splitting one logical schema change into two. That split was not done here.

**Rollback — one unified rule:**

> Reverting this migration is safe **only while zero credential-less rows exist.** Both reversions share that single precondition.

| Reversion | Fails if | Operational consequence |
|---|---|---|
| `hashedPassword` → `NOT NULL` | any `hashedPassword IS NULL` | Postgres rejects the `ALTER`. |
| `nickName` → global `@unique` | any duplicate `nickName` — which only placeholders can create | Postgres rejects the `CREATE UNIQUE INDEX`. |

Because the two preconditions are the same condition, **ADR-1 adds no new rollback class** — it inherits the one the proposal already documented. That was a deciding factor against option C, whose de-duplication requirement would have been a genuinely separate and worse hazard.

**The real operational consequence, said plainly:** once a placeholder carries expense history, **this migration is effectively one-way.** You cannot delete the row (`Restrict` on `Expense.payer`) and you cannot back-fill a password for a human who never chose one. Rolling back then means deciding, per placeholder, whether to issue a claim link or reassign its expense history to a real member — a manual data operation, not a `prisma migrate` command. **Put this sentence in the migration file's header comment.** Code rollback (revert the services, leave the columns) is always safe and is the correct emergency lever: claim tokens become inert and placeholders simply stop being creatable.

---

## Test seams

Strict TDD. `pnpm --filter backend test && pnpm --filter frontend test`.

**Harness prerequisite — do this first.** `src/lib/__mocks__/prisma.js` has **no `user` delegate at all** and no `groupMember.create`/`update`/`count`. Extend that shared mock (the file's own header tells you to extend, not to redefine inline) before any test is written:

```js
user:        { findUnique, findFirst, create, update, updateMany },
groupMember: { findUnique, findMany, create, update, count },
```

`$transaction` already runs its callback against the same object (`:85`), so `tx.user.updateMany` resolves for free.

| Seam | Must prove |
|---|---|
| `addPlaceholder` | owner-only; creates `email: null`, `hashedPassword: null`; membership `ACTIVE`; `GROUP_FULL` at 10; `nickName` required and non-empty |
| `nickName` collision | two placeholders may share a `nickName`; a placeholder may share one with a real account; **two real accounts may not** |
| `register` / `inviteMember` lookup | `findFirst({ nickName, email: { not: null } })` never resolves a placeholder — proves invite-by-nickName cannot target a ghost |
| `login` guard | credential-less row → `INVALID_CREDENTIALS` 401, **identical to unknown email**; `comparePassword` never reached |
| `generateResetToken` guard | credential-less row → `null`, **identical to unknown email** |
| `resetPassword` reachability | a credential-less row can never obtain a reset token (ADR-8's proof-by-test) |
| `comparePassword(plain, null)` | returns `false`, does not throw — `utils/__tests__/password.test.js` |
| `consumeClaimToken` happy path | sets credentials on the **same `User.id`**; clears token; history assertions hold |
| **claim single-use** | second call → `ALREADY_CLAIMED` 409 via `updateMany` count 0 — follow `payment-concurrency.test.js` |
| claim expiry | past `claimExpires` → `TOKEN_EXPIRED` 410 |
| claim cap behavior | `ACTIVE` member at a full group **can** claim; `REMOVED` member at a full group **cannot** |
| claim validation | `EMAIL_EXISTS`, `NICKNAME_EXISTS` before any write |
| `renamePlaceholder` | owner-only; wrong-group `targetUserId` → 404; claimed row → `FORBIDDEN` |
| `removeMember` on a placeholder | status → `REMOVED`, `User` row survives, balances unchanged |
| owner-never-placeholder | `Group.ownerId` always resolves to a credentialed row |
| `accept`/`rejectPayment` bypass | owner succeeds for any member; a third party still gets 403; concurrent accept still 409 |

---

## Review guidance

**Read in this order:** schema + migration → auth guards → `addPlaceholder` → claim → payment bypass.

**Size forecast: ~600-750 changed lines including tests** — over the 400-line budget. Recommend chaining; final call belongs to `sdd-tasks` and the Review Workload Guard. A natural boundary, each independently verifiable and revertible:

| PR | Content | Independently shippable? |
|---|---|---|
| 1 | Schema + migration + ADR-8 auth guards + mock extension | Yes — hardens auth, creates no placeholders |
| 2 | `addPlaceholder` + `renamePlaceholder` + removal coverage | Yes — placeholders exist, not yet claimable |
| 3 | Claim token issue + consume | Yes |
| 4 | Payment owner bypass (ADR-9) | Yes — fully independent of 1-3 |

PR 1 landing alone is the safest possible first step: it tightens the auth surface and makes nothing new reachable.

**Explicitly out of scope — do not flag:** frontend UI; login rate limiting (pre-existing, tracked); the `removeMember`/`leaveGroup` debt asymmetry; the owner-bypass race (already guarded at `payment.service.js:305-310`); the 53 duplicated projections (ADR-1, deferred with a stated trigger); `User.name`/`lastName` remaining dead.

## Blast radius

| File | Change |
|---|---|
| `prisma/schema.prisma` | `hashedPassword` nullable; `nickName` partial unique; `claimToken`/`claimExpires` |
| `prisma/migrations/<new>/migration.sql` | New, with the one-way warning in its header |
| `src/utils/password.js` | 1-line `comparePassword` guard |
| `src/services/auth.service.js` | 2 guards + 1 `findUnique`→`findFirst` |
| `src/services/membership.service.js` | `addPlaceholder`, `renamePlaceholder`, 1 `findUnique`→`findFirst` |
| `src/services/invite.service.js` | `generateClaimLink`, `validateClaimToken`, `consumeClaimToken` |
| `src/services/payment.service.js` | 2 lines (`:288`, `:357`) |
| `src/controllers/membership.controller.js` + `routes/membership.routes.js` | 2 endpoints |
| `src/controllers/invite.controller.js` + new `routes/claim.routes.js` + `index.js` | Claim endpoints + mount |
| `src/schemas/group.schemas.js`, `src/schemas/auth.schemas.js` | Zod schemas |
| `src/lib/__mocks__/prisma.js` | `user` delegate + `groupMember` writes |
| `src/services/__tests__/`, `src/utils/__tests__/` | New specs |

**Member-projection sites touched: 0 of 53.** That number is the whole case for ADR-1.
