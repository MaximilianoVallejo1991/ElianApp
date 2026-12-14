# Proposal: Placeholder Members — Frontend Surface

## Intent

The `placeholder-members` backend shipped today (archived `2026-12-14-placeholder-members`). **Zero of it is reachable from the UI.** An owner cannot add the friend who pays for everything, or the elderly relative who will never register, and the person holding a claim link lands on a 404.

Four endpoints, one public, currently have no client. This change builds that client — nothing more.

## Scope

### In Scope

| Piece | Lands in |
|---|---|
| Add placeholder by name | `MemberManagementPanel.jsx` (already owner-gated) |
| Rename (unclaimed only) | `MemberManagementPanel.jsx`, per-row |
| Issue + display one-time claim link | `MemberManagementPanel.jsx` → copy UX mirroring `InviteModal.jsx` |
| Public claim page | New `ClaimPage.jsx` on new public route `/claim/:token` |
| `claimService` + `membershipService` methods | `services/api.js`, existing per-domain object pattern |
| Centralized error-code → i18n-key map | New pure module + Vitest unit tests |
| `claim.*` / `member.*` strings in `en.json` + `es.json` | Full `t()` coverage, no hardcoded literals |

### Out of Scope

- **Installing `@testing-library/react`** — settled; see Risks.
- Refactoring the 46 `nickName`/`email` read sites. Exploration verified **all 46 across 10 files render placeholders correctly with zero changes**; the two `email &&` renders (`MemberManagementPanel.jsx:160-164`, `GroupDetailPage.jsx:959-961`) are presentational guards that correctly omit a missing email line. **No refactor is needed or justified — do not propose one.**
- Fixing `RegisterPage.jsx`'s hardcoded English strings. Pre-existing debt; new code must not copy it.
- Persisting/re-viewing issued claim links, claim-link history, hard-deleting a placeholder.
- Centralizing error handling for *existing* features. The new map covers the new codes; migrating old components is a follow-up.

## Capabilities

### New Capabilities

- None. This is the client for an existing capability, not a new behavior domain.

### Modified Capabilities

- `placeholder-members`: add client-observable requirements — owner entry points for create/rename/issue-link, the public claim screen reachable with no session, and localized surfacing of every documented error code.

## Approach

Extend what exists; invent nothing.

1. **Services** — add `membershipService.addPlaceholder/renamePlaceholder/generateClaimLink` and a new `claimService.validate/consume`, following the existing plain per-domain-object pattern in `services/api.js`. The Axios response interceptor already normalizes errors to `.message` + `.code`, so no client-side error plumbing is needed.
2. **Owner actions** — extend `MemberManagementPanel.jsx`. It already has the owner gate, the per-member row, and the error-banner pattern. `InviteModal.jsx` stays untouched as a sibling flow.
3. **Public route** — `/claim/:token` outside `ProtectedRoute`, alongside `/login` and `/register`. **This is the first route with no precedent for assuming zero session**: it must render with `user === null` and `isLoading` possibly unresolved, and must never redirect to `/login`.
4. **Error map (settled decision 3)** — one shared pure module mapping code → i18n key, replacing the ad hoc per-component ternary whose only precedent is `RegisterPage.jsx:47-51`. Pure, dependency-free, **unit-tested under the existing Vitest setup**.

### Error codes the UI must handle

| Code | HTTP | Surfaced on | Message must convey |
|---|---|---|---|
| `NICKNAME_EXISTS` | 400 | create, rename, claim | the name is taken **in THIS group** — not a generic failure |
| `GROUP_FULL` | 400 | create, **claim** | the 10-member cap; **a placeholder consumes a slot** |
| `NOT_A_PLACEHOLDER` | 400 | issue link | this member already has an account |
| `EMAIL_EXISTS` | 400 | claim | **(see Discoveries)** you already have an account — log in instead |
| `ALREADY_CLAIMED` | 409 | claim | already completed; go log in |
| `TOKEN_EXPIRED` | 410 | claim | ask the owner for a new link |
| `INVALID_TOKEN` | 404 | claim | link is not valid |
| `FORBIDDEN` | 403 | owner actions | only the owner can do this |

## Discoveries — brief was incomplete, verified against shipped code

| # | Finding | Evidence | Consequence |
|---|---|---|---|
| 1 | **`EMAIL_EXISTS` (400) is a 7th claim error code**, omitted from the brief. It is plausibly the *most likely* real-world claim failure — the person already registered. | `invite.service.js:399-402`; `spec.md` "Claim Sets Claimer-Chosen Credentials"; JSDoc `@throws` at `:382` | Must be in the map and the claim page. |
| 2 | ~~`GET /claims/:token` returned only `{ userId, nickName }`~~ — **RESOLVED by PR #21 before this change starts.** It now returns `{ userId, nickName, groupId, groupName }`, resolved through the placeholder's own `GroupMember`. | `invite.service.js` `validateClaimToken`; `openspec/specs/placeholder-members/spec.md` | The claim page CAN name the group, the way `RegisterPage` shows its invite banner. Design should use it — the trust signal matters most for the user least able to judge it. |
| 3 | ~~A successful claim did NOT log the user in.~~ **RESOLVED by PR #21 before this change starts.** `consumeClaim` now issues the session exactly as `register` does, via the shared `src/utils/auth-cookie.js`. A failed claim still sets no cookie — enforced by control flow, since `consumeClaimToken` throws on every failure path. | `invite.controller.js` `consumeClaim`; `invite.controller.test.js:71,83` | The claimer finishes the form already logged in. No client-side re-login workaround is needed. |

## UX problems this change must solve, not just cover

- **The raw token is shown once and is unrecoverable.** Re-issuing silently invalidates the previous link. The copy affordance must be unmissable and the consequence stated plainly, not buried.
- **The claim page is opened by the least technical person in the group** — from a WhatsApp link, on a phone, with no account and no context. It must explain what it is, and name the group (now available per Discovery 2), before asking for an email and a password.
- `GROUP_FULL` reaching the *claimer* (REMOVED-member reactivation) means a stranger sees a cap error they cannot act on. Needs copy that points them back at the owner.

## Affected Areas

| Area | Impact | Description |
|---|---|---|
| `apps/frontend/src/App.jsx` | Modified | New public `/claim/:token` route |
| `apps/frontend/src/services/api.js` | Modified | `claimService`; 3 `membershipService` methods |
| `apps/frontend/src/components/MemberManagementPanel.jsx` | Modified | Create / rename / issue-link actions |
| `apps/frontend/src/pages/ClaimPage.jsx` | New | Public claim screen |
| `apps/frontend/src/utils/<errorMessages>.js` | New | Code → i18n-key map (pure, tested) |
| `apps/frontend/src/utils/__tests__/` | New | Unit tests for the map + any extracted validation |
| `apps/frontend/src/locales/{en,es}.json` | Modified | New namespace + error strings |
| `apps/frontend/src/pages/GroupDetailPage.jsx` | **None** | Already passes `members` through correctly |

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| **No component tests (accepted).** RTL is not installed; all 4 existing test files are pure-function unit tests of `src/utils/*.js`. **The public claim page — the only screen a stranger opens with no session, and the one that writes credentials — ships with no automated coverage.** | High (certain) | Accepted by explicit decision. Partially offset: push logic out of components into pure, tested modules (error map, claim-form validation). **Manual verification of the claim page is mandatory before merge, not optional.** Strict TDD still applies to every pure module — the exemption covers *components*, not everything. |
| `FRONTEND_URL` on Render not matching the deployed Vercel origin → every claim link points nowhere, **with no code-level safeguard and nothing detecting it** | Medium | Pre-merge environment sign-off by whoever manages deploys. Cannot be fixed in frontend code. |
| Owner loses the one-time token before copying it | Medium | Unmissable copy affordance + explicit "re-issuing invalidates the old link" wording. |
| Claim page caught by auth redirect or renders during unresolved `isLoading` | Medium | Route placed outside `ProtectedRoute`; must be exercised in a real logged-out browser session. |
| New map diverges from the backend's real codes | Low | Codes enumerated above from shipped source, not from the brief. |

## Rollback Plan

Frontend-only and fully additive. Revert the commit(s): the new route, services, and page disappear; `MemberManagementPanel` returns to its prior actions. **No migration, no backend change, no data touched.** Placeholders already created keep rendering correctly everywhere (the 46 verified read sites need nothing), and already-issued claim links simply 404 again — exactly today's state. Partial rollback is also safe: dropping only `/claim/:token` leaves owner-side creation working, with links unusable.

## Dependencies

- `placeholder-members` backend — **shipped and live.** No blocking code dependency.
- **`FRONTEND_URL` env sign-off** — the one true prerequisite, and it lives outside this repo's code.

## Success Criteria

- [ ] An owner adds a placeholder by name only, from the group UI, and sees it in every member list, expense split, and balance.
- [ ] An owner renames an unclaimed placeholder; the action is unavailable once claimed.
- [ ] An owner issues a claim link, copies it, and understands that re-issuing invalidates the previous one.
- [ ] A logged-out stranger opens `/claim/:token` on a phone, understands what it is, and completes the claim.
- [ ] All 8 error codes render a specific, actionable, translated message — including `EMAIL_EXISTS` and `GROUP_FULL`.
- [ ] Zero hardcoded user-facing strings; `en.json` and `es.json` are key-for-key complete.
- [ ] The error map is unit-tested and `pnpm --filter frontend test` passes.
- [ ] Manual claim-page walkthrough completed and recorded in verify.

## Open Questions for `sdd-design`

1. ~~Post-claim destination.~~ **CLOSED by PR #21**: the claim now authenticates, so the claimer lands logged in. Design decides only *where* they land — the group they just joined is the obvious candidate, since `groupId` is returned.
2. **Claim link surfacing.** Inline in the member row, or a dedicated modal like `InviteModal`? Given the token is shown exactly once, how is "copied" confirmed and how is re-issue gated?
3. ~~Claim page with no group context.~~ **CLOSED by PR #21**: `validateClaimToken` returns `groupId` and `groupName`. The backend follow-up this question asked for was done rather than worked around.
4. **i18n namespace**: `claim.*` + `member.*` vs. nesting under `member.claim.*`.
5. **Error-map shape**: flat `code → key` object, or a function taking `(code, context)` so `NICKNAME_EXISTS` can read differently on create vs. claim? Affects testability.
6. Visual design, component library, and layout — deliberately not decided here.

## Delivery Risk Assessment (`ask-on-risk`)

**Medium.** No schema, no backend, no data loss, fully revertible. But it touches an authentication-adjacent public surface that writes credentials, ships without component tests, and depends on an environment variable outside the repo. Size forecast spans services + a panel extension + a new page + two locale files + tests — plausibly over the 400-line budget. The split call belongs to `sdd-tasks`; the natural boundary is **owner-side actions** (services + panel + error map + tests) before **the public claim page**.
