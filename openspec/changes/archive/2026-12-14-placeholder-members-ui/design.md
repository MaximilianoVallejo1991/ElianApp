# Design: Placeholder Members — Frontend Surface

## Technical Approach

Extend three existing files, add two components and two pure utils. No new dependency, no new pattern, no design system.
`MemberManagementPanel.jsx` stays a presentational panel driven by callbacks (its existing remove/freeze shape); `GroupDetailPage.jsx` owns the service calls plus `loadGroup()` refresh for create/rename. Claim-link issuance returns data nobody else needs, so it calls the service directly from its own modal — exactly how `InviteModal.jsx` already works.

All error copy resolves through one pure `(code, context) → i18n key` function. The claim page is a public sibling of `/register`, not a variant of it.

## Architecture Decisions

### 1. Claim link: dedicated modal, three deliberate divergences from `InviteModal`

**Choice**: `components/ClaimLinkModal.jsx`, mirroring `InviteModal.jsx`'s layout, clipboard handler and `execCommand` fallback.

| Option | Trade-off | Verdict |
|---|---|---|
| Inline in member row | Zero new files. But a ~60-char URL inside a `flex` row is unreadable on mobile, any `loadGroup()` re-render destroys it permanently, and there is no room to state the re-issue consequence | Rejected — the one-shot token makes row-local state a data-loss bug |
| Dedicated modal | One new file (~140 lines), reuses a proven copy affordance | **Chosen** |

Divergences, each forced by the token being unrecoverable:

| `InviteModal` does | `ClaimLinkModal` must | Why |
|---|---|---|
| POSTs in `useEffect` on mount | Opens on an explanatory screen; issuing requires an explicit button press | Opening a modal must never invalidate a link the owner already shared |
| Resets `copied` after 2500 ms | `copied` is sticky for the modal's lifetime; the footer button reads `claim.doneCopied` only after a copy | A transient toast is the wrong confirmation for a value that cannot be recovered |
| Single "Copy link" button | Re-issue after a copy requires the panel's existing two-button confirm pattern (`MemberManagementPanel.jsx:197-214`) | Prevents destroying a live link by reflex |

**Spec note (Requirement 3)**: the group payload exposes no `claimTokenHash`/issued-at, so the frontend *cannot* know whether a link is outstanding. The requirement is satisfied by stating the invalidation consequence **before every issuance, unconditionally**. Conditional wording would need a backend field that does not exist; do not fake it.

### 2. Error map: explicit `context → code → key` table behind `resolveErrorKey(code, context)`

**File**: `apps/frontend/src/utils/errorKeys.js` · tests `utils/__tests__/errorKeys.test.js`

A flat map cannot satisfy spec Requirement 5 (`NICKNAME_EXISTS` and `GROUP_FULL` need different copy for owner vs. claimer), and the mismatch is not worth arguing down — the claimer-facing `GROUP_FULL` text is the entire point of that requirement. Rejected the alternative of deriving the key from a namespace (`` `${ns}.errors.${code}` ``): clever, but hides the matrix a reviewer needs to read, and blocks rename diverging from create later.

```js
const FALLBACK_KEY = 'common.errorUnknown';
const ERROR_KEYS = {
  placeholderCreate: { NICKNAME_EXISTS: 'member.errors.NICKNAME_EXISTS', GROUP_FULL: 'member.errors.GROUP_FULL', FORBIDDEN: 'member.errors.FORBIDDEN', /* … */ },
  placeholderRename: { /* same NICKNAME_EXISTS key as create — Requirement 2 */ },
  claimLink:         { NOT_A_PLACEHOLDER: 'member.errors.NOT_A_PLACEHOLDER', FORBIDDEN: 'member.errors.FORBIDDEN' },
  claim:             { NICKNAME_EXISTS: 'claim.errors.NICKNAME_EXISTS', GROUP_FULL: 'claim.errors.GROUP_FULL', EMAIL_EXISTS: 'claim.errors.EMAIL_EXISTS', ALREADY_CLAIMED: …, TOKEN_EXPIRED: …, INVALID_TOKEN: … },
};
export function resolveErrorKey(code, context) {
  return ERROR_KEYS[context]?.[code] ?? FALLBACK_KEY;
}
```

Also maps `VALIDATION_ERROR` (emitted by `validate.middleware.js` with `message: 'Validation failed'`) and `UNKNOWN_ERROR` (set by the api interceptor) to the fallback — both are reachable and neither has user-readable copy today.

### 3. i18n: `claim.*` top-level, owner strings under `member.*`, error copy in code-keyed `errors` sub-objects

`invite.*` is already a top-level sibling flow, so `claim.*` matches. Owner-side strings belong to `member.*` because they render inside the member panel. Depth-3 `errors.{CODE}` follows the existing `expense.categories.{ENUM}` precedent (line 114) — the only place the codebase already nests, and for exactly this reason: an enumerated code-keyed lookup. Raw `SCREAMING_CASE` codes as keys, same as the categories table.

### 4. Post-claim landing: `/groups/{groupId}` with `replace: true`

`groupId` arrives from `GET /claims/:token`, and the group named on screen is the payoff. `replace` so Back cannot return to a now-dead token page.
`navigate()` does not throw; the real failure is the session cookie not arriving (blocked cross-site cookie). Then `/groups/:id` hits `ProtectedRoute`, `getMe()` returns null, and the user lands on `/login` — a correct, non-destructive fallback, because the claim already succeeded and they can sign in with the credentials they just set. No retry logic. Design for this, don't engineer around it.

### 5. Placeholder treatment: a third badge plus the subtitle slot the missing email vacates

The row already speaks in pills (`member.owner`, `member.frozen`). Add `member.placeholder` in `bg-secondary/10 text-secondary` — in-palette, distinct from owner (`cta`) and frozen (`blue`). Text only: do **not** copy `member.frozen`'s embedded emoji.
`MemberManagementPanel.jsx:160` already omits the email line for placeholders, leaving a visual hole; fill it with `member.placeholderHint` in the same `text-xs text-text-muted` slot. Both vanish on claim, satisfying Requirement 6's second scenario for free.

Predicate: `isPlaceholderMember(member)` — `email` is in every backend member projection (`balance.service.js:96` et al.) and is `null` only for placeholders. Returns `false` for a malformed row with no `user` object, so no owner action is ever offered on a shape we do not understand.

### 6. Claim page order — logged-out, non-technical, mobile, arriving from WhatsApp

Strict sequence; nothing asks for input before the visitor knows what this is.

| # | Renders | Why it is here and not later |
|---|---|---|
| 0 | Spinner while `GET /claims/:token` resolves. Invalid/expired/claimed ⇒ terminal message + the one action available (ask the owner / sign in), **and no form at all** | Never attach a credential form to a dead token |
| 1 | `ElianApp` wordmark + `LanguageSwitcher` | Trust anchor; language detection may be wrong and this user may not read English |
| 2 | "{{nickName}}, you were added to {{groupName}}" | Recognition before anything else — their own name and the group's name are what make this not a scam |
| 3 | One sentence on what submitting does, one on history being preserved | Informed consent precedes the password field |
| 4 | Form: nickName (pre-filled, editable) → email → password | Nickname first because it is pre-filled and confirms identity; credentials only after the premise is accepted |
| 5 | Submit |  |
| 6 | "Already have an account? Sign in" | `EMAIL_EXISTS` is the likeliest real failure; the escape hatch must be visible *before* they hit it |

Single column `max-w-md`, labels on every input, `autoComplete="email" / "new-password" / "name"`, `noValidate` + own validation — RegisterPage's layout, with full `t()` coverage it does not have.
If a session already exists (owner testing their own link), show a notice that completing this signs them out of the current account, gated on `!isLoading && user`.

### 7. Route placement

```jsx
<Route path="/claim/:token" element={<ClaimPage />} />   // with /login, /register — above the ProtectedRoute block
```
Today's "404" is literally `<Route path="*" element={<Navigate to="/groups" replace />} />` (`App.jsx:66`) swallowing `/claim/...`, then `/groups` bouncing to `/login`. The new route sits before it and outside `ProtectedRoute`, so no auth check runs.
`ClaimPage` MUST NOT gate on `isLoading` or `user`; it may read `user` only for the notice in §6. Its spinner is its own token validation, never the auth spinner.

## Data Flow

```
Owner                                    Claimer (no session)
  │ GroupDetailPage                        │ /claim/:token  (public route)
  ├─ onAddPlaceholder ─► membershipService  ├─ claimService.validate ─► {userId,nickName,groupId,groupName}
  │     .addPlaceholder ─► loadGroup()      │        │ fail ─► resolveErrorKey(code,'claim') ─► terminal screen
  ├─ onRenamePlaceholder ─► …rename ────────┤
  │                        ─► loadGroup()   ├─ validateClaimForm()  (client, mirrors consumeClaimSchema)
  └─ MemberManagementPanel                  └─ claimService.consume ─► Set-Cookie ─► navigate(/groups/:groupId, replace)
        └─ ClaimLinkModal                            │ fail ─► resolveErrorKey(code,'claim')
             └─ membershipService.generateClaimLink ─► { url, token, expiresAt }  ← shown once
```

## File Changes

| File | Action | Description |
|---|---|---|
| `src/services/api.js` | Modify | `membershipService.addPlaceholder/renamePlaceholder/generateClaimLink`; new `claimService` placed beside `inviteService` — a distinct token mechanism per the backend spec, not folded into it |
| `src/App.jsx` | Modify | Public `/claim/:token` route + import |
| `src/components/MemberManagementPanel.jsx` | Modify | Create form, per-row rename + claim-link actions, placeholder badge/hint. **Must add `groupId` to the destructure — it is passed at `GroupDetailPage.jsx:1422` but currently unread** |
| `src/pages/GroupDetailPage.jsx` | Modify | `handleAddPlaceholder` / `handleRenamePlaceholder` + two props. **Correction: the proposal lists this file as "None"** — create and rename need `loadGroup()` to satisfy "without a page reload" |
| `src/components/ClaimLinkModal.jsx` | New | One-time link display, sticky copy confirmation, gated re-issue |
| `src/pages/ClaimPage.jsx` | New | Public claim screen, §6 order |
| `src/utils/errorKeys.js` | New | `resolveErrorKey(code, context)` |
| `src/utils/placeholderMembers.js` | New | `isPlaceholderMember`, `validateClaimForm` — one module for the domain, mirroring `expensePermissions.js` |
| `src/utils/__tests__/errorKeys.test.js` | New | See Testing Strategy |
| `src/utils/__tests__/placeholderMembers.test.js` | New | See Testing Strategy |
| `src/locales/{en,es}.json` | Modify | `claim.*`, `member.*` additions, `common.errorUnknown` |

## Interfaces / Contracts

```js
// services/api.js — existing per-domain plain-object convention; interceptor already yields .message/.code/.status
export const membershipService = {
  /* … */
  addPlaceholder:     (groupId, nickName)         => api.post(`/groups/${groupId}/members/placeholder`, { nickName }),
  renamePlaceholder:  (groupId, userId, nickName) => api.patch(`/groups/${groupId}/members/${userId}/name`, { nickName }),
  generateClaimLink:  (groupId, userId)           => api.post(`/groups/${groupId}/members/${userId}/claim-link`),
};

export const claimService = {
  validate: (token)                              => api.get(`/claims/${token}`),
  consume:  (token, { email, password, nickName }) => api.post(`/claims/${token}`, { email, password, nickName }),
};

// utils/placeholderMembers.js
isPlaceholderMember(member) -> boolean              // false when `member.user` is absent
validateClaimForm({ nickName, email, password }) -> { field, key } | null
```

### Discovered constraint — the claim nickName is stricter than the placeholder name

`addPlaceholderSchema` accepts any string ≥1 char; `consumeClaimSchema` requires `/^[a-zA-Z0-9_]+$/`, 3–30 (`auth.schemas.js:84-88`, identical to `registerSchema`). **An owner can create "Mamá" or "Carlos Pérez", and the claimer cannot submit that name** — accents and spaces are rejected server-side with an opaque `VALIDATION_ERROR` / "Validation failed".

`validateClaimForm` transcribes `consumeClaimSchema` 1:1 and explains the restriction in plain language at the field, so the pre-filled name is corrected before submission rather than bouncing off the server. This is the same drift contract `expensePermissions.js` documents in its header, and it is the single highest-value thing covered by a test in this change. `RegisterPage.jsx:66-74` validates looser than its own server schema (min 2, no regex) — a pre-existing bug the claim page must not copy.

## Testing Strategy

Components are exempt (no RTL, settled). Logic is pushed into the two pure modules so the exemption costs as little as possible. Strict TDD applies to both: tests first.

| Layer | What | Approach |
|---|---|---|
| Unit — `errorKeys` | **Every context × code resolves to a key present in both `en.json` and `es.json`** | Import both locale JSONs in the test and walk `ERROR_KEYS`. Turns spec Requirement 7 (locale completeness) into automation despite no component tests — the highest-leverage test here |
| Unit — `errorKeys` | `NICKNAME_EXISTS` and `GROUP_FULL` resolve to **different** keys for `placeholderCreate` vs `claim` | Direct assertion of Requirement 5's core claim |
| Unit — `errorKeys` | Unknown code, unknown context, `undefined`/`null` ⇒ `FALLBACK_KEY` | Never render a blank error |
| Unit — `placeholderMembers` | `isPlaceholderMember`: `email: null` true, real email false, `{}`/`null` **false** | Malformed row must not get owner actions |
| Unit — `placeholderMembers` | `validateClaimForm`: "Mamá" and "Carlos Pérez" rejected, <3, >30, bad email, password <6, valid passes | 1:1 against `consumeClaimSchema` |
| Manual — **merge gate** | Claim page in a real logged-out browser (mobile viewport): one success ending authenticated on `/groups/:id`, one error path (expired or already-used token) showing its specific message | Spec Requirement 8. Record the outcome in the verify report (`sdd-verify`), not in a commit message |

## Migration / Rollout

No migration. Fully additive, frontend-only, revertible per the proposal's rollback plan.

**`FRONTEND_URL` — not fixable here.** The backend builds `${FRONTEND_URL}/claim/${rawToken}`; if Render's value does not match the deployed Vercel origin, every link points nowhere and nothing detects it. The frontend cannot validate or correct a URL it did not build. The only frontend-side effect available is that `ClaimLinkModal` renders the full URL as visible text, so a wrong origin is at least *observable* by the owner — that is observation, not mitigation. **Requires deploy-side sign-off before merge.**

## Review Workload Forecast (input to `sdd-tasks`)

Estimated ≈ 700–750 changed lines across 11 files (panel ~+120, `ClaimPage` ~220, `ClaimLinkModal` ~140, utils+tests ~215, locales ~70, services/routes ~30).
**400-line budget risk: High. Chained PRs recommended: Yes.** Natural boundary: (1) pure utils + services + tests, (2) panel + `ClaimLinkModal` + owner locales, (3) `ClaimPage` + route + claim locales. The split call is `sdd-tasks`'s.

## Open Questions

- [ ] `FRONTEND_URL` deploy-side sign-off — owner outside this repo, blocks the claim flow end-to-end but not implementation.
- [ ] Nothing else. Questions 1–6 from the proposal are resolved above; alternatives are recorded so they can be overridden at review.
