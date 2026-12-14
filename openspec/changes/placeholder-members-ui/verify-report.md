## Verification Report

**Change**: placeholder-members-ui
**Version**: delta spec `specs/placeholder-members/spec.md` (ADDED requirements)
**Mode**: Strict TDD
**Verified at**: `main` @ `083d7a3` (PRs #22-#26), 2026-12-14
**Artifact store**: hybrid

### Completeness
| Metric | Value |
|--------|-------|
| Tasks total | 29 |
| Tasks complete | 27 |
| Tasks incomplete | 2 (2.11 manual owner smoke, 3.9 manual claim-page walkthrough) |

Neither manual task was performed or simulated by this verification. Task 3.9 is still open: the owner waived the pre-merge gate, which did not satisfy it.

### Build & Tests Execution
**Build**: Passed (`pnpm -r run build`, exit 0; 458 modules; non-blocking CSS selector and chunk-size warnings)

**Tests**: 266 passed, 0 failed, 0 skipped
```text
pnpm --filter backend test   -> 17 files, 172 tests passed (exit 0)
pnpm --filter frontend test  ->  7 files,  94 tests passed (exit 0)
```

**Coverage**: see "Changed File Coverage" (configured threshold: 0)

### TDD Compliance
| Check | Result | Details |
|-------|--------|---------|
| TDD evidence reported | Partial | The table covers only the PR3 locale work. PR1 rows point to "the previous record", which the same topic key overwrote |
| All testable tasks have tests | Yes | `errorKeys`, `placeholderMembers` and service methods each have a test file |
| RED confirmed (tests exist) | Yes (files) | 3/3 files exist; the RED ordering of PR1 cannot be independently confirmed |
| GREEN confirmed (tests pass) | Yes | 42 change-related tests pass |
| Triangulation adequate | Yes | Multiple cases with differing expected values |
| Safety net for modified files | Not reported | No SAFETY NET column in the evidence table |

### Test Layer Distribution
| Layer | Tests | Files | Tools |
|-------|-------|-------|-------|
| Unit | 42 | 3 | Vitest |
| Integration | 0 | 0 | not installed (accepted: no React Testing Library) |
| E2E | 0 | 0 | not installed |
| **Total** | **42** | **3** | |

### Changed File Coverage
| File | Line % | Branch % | Rating |
|------|--------|----------|--------|
| `apps/frontend/src/utils/errorKeys.js` | 100 | 100 | Excellent |
| `apps/frontend/src/utils/placeholderMembers.js` | 100 | 100 | Excellent |
| `apps/frontend/src/services/api.js` | 23.94 (whole file) | 15.38 | Low |
| `apps/frontend/src/pages/ClaimPage.jsx` | 0 | 0 | Low |
| `apps/frontend/src/components/ClaimLinkModal.jsx` | 0 | 0 | Low |
| `apps/frontend/src/components/MemberManagementPanel.jsx` | 0 | 0 | Low |
| `apps/frontend/src/pages/GroupDetailPage.jsx` | 0 | 0 | Low |
| `apps/frontend/src/App.jsx` | 0 | 0 | Low |
| `apps/frontend/src/context/AuthContext.jsx` | 0 | 0 | Low |

### Assertion Quality
No tautologies, ghost loops or assertions that skip production code. Loops in `errorKeys.test.js` iterate non-empty literal tables.
**Assertion quality**: 0 CRITICAL, 0 WARNING (one coverage gap listed under SUGGESTION).

### Quality Metrics
**Linter**: 3 errors in changed files (`AuthContext.jsx:4` react-refresh export; `GroupDetailPage.jsx:14` and `:142` unused vars). The flagged symbols already existed before this change.
**Type checker**: Not applicable (plain JavaScript).

### Spec Compliance Matrix
PARTIAL means a passing unit test covers the pure logic or request shape, but not the rendered behavior.

| Requirement | Scenario | Covering test | Result |
|-------------|----------|---------------|--------|
| R1 Create placeholder | Owner creates through the UI | `placeholderClaim.api.test.js` (addPlaceholder) | PARTIAL |
| R1 | Entry point hidden from non-owner | none | UNTESTED |
| R1 | NICKNAME_EXISTS on create | `errorKeys.test.js` | PARTIAL |
| R1 | GROUP_FULL on create | `errorKeys.test.js` | PARTIAL |
| R2 Rename | Owner renames | `placeholderClaim.api.test.js` (renamePlaceholder) | PARTIAL |
| R2 | Unavailable once claimed | `placeholderMembers.test.js` | PARTIAL |
| R2 | NICKNAME_EXISTS on rename | `errorKeys.test.js` | PARTIAL |
| R3 Claim link | Issue and see once | `placeholderClaim.api.test.js` (generateClaimLink) | PARTIAL |
| R3 | Invalidation stated before re-issue | none | UNTESTED |
| R3 | NOT_A_PLACEHOLDER surfaced | `errorKeys.test.js` | PARTIAL |
| R3 | Action not offered when claimed | `placeholderMembers.test.js` | PARTIAL |
| R4 Public claim page | Renders with no session | none | UNTESTED |
| R4 | Names group and explains before credentials | none | UNTESTED |
| R4 | Successful claim leaves visitor authenticated | none | UNTESTED |
| R5 Error codes | GROUP_FULL on claim | `errorKeys.test.js` | PARTIAL |
| R5 | EMAIL_EXISTS on claim | `errorKeys.test.js` | PARTIAL |
| R5 | ALREADY_CLAIMED on reuse | `errorKeys.test.js` (mapping only) | FAILING (see C4) |
| R5 | TOKEN_EXPIRED | `errorKeys.test.js` | PARTIAL |
| R5 | INVALID_TOKEN | `errorKeys.test.js` | PARTIAL |
| R5 | FORBIDDEN on owner action | `errorKeys.test.js` | PARTIAL |
| R6 Placeholder indicator | Distinguishable in list | `placeholderMembers.test.js` | PARTIAL |
| R6 | Disappears once claimed | `placeholderMembers.test.js` | PARTIAL |
| R7 Localization | en/es counterparts | `errorKeys.test.js` (error and validation keys only) | PARTIAL |
| R7 | No hardcoded literal on claim page | none | UNTESTED |
| R8 Merge gate | Walkthrough recorded before merge | none (manual) | UNTESTED, NOT PERFORMED |

**Compliance summary**: 0/25 fully compliant by runtime test, 17 partial, 7 untested, 1 failing.

Supplementary check (ad hoc script, not part of the suite): `en.json`/`es.json` are key-for-key identical except the pre-existing `expense.splitByExact`.

### Correctness (Static Evidence)
| Requirement | Status | Notes |
|------------|--------|-------|
| R1 Create | Implemented | Name-only form, owner-gated, `loadGroup()` refresh, localized errors |
| R2 Rename | Implemented | Shown only when `isPlaceholderMember` |
| R3 Claim link | Implemented | Explicit issue button, link held only in component state, warnings before issue and re-issue |
| R4 Public page | Implemented | Route outside `ProtectedRoute`; no gating on `isLoading`/`user`; post-claim session loaded since `e362a81` |
| R5 Error codes | Implemented with a gap | ALREADY_CLAIMED is mapped but not reached by sequential reuse (C4) |
| R6 Indicator | Implemented | Badge plus hint line |
| R7 Localization | Implemented | No new literals found beyond the `ElianApp` brand name |
| R8 Manual gate | Not met | Merged without it |

### PR #26 (post-claim session refresh) Against the Spec
`ClaimPage.handleSubmit` now awaits `refreshUser()` (`AuthContext.getMe`, `GET /auth/me`) before navigating. No login endpoint is called, so R4 "authenticated with no separate login step" is met by static inspection. Before this fix the scenario failed in the merged build: `AuthContext` loaded the user only on mount, so `ProtectedRoute` redirected to `/login`. This is the defect the waived walkthrough (step 5) was written to catch. The fix has no regression test and was not exercised at runtime by this verification.

### Coherence (Design)
| Decision | Followed? | Notes |
|----------|-----------|-------|
| D1 Dedicated claim-link modal, three divergences | Yes | |
| D2 `resolveErrorKey(code, context)` table | Yes | |
| D3 `claim.*` / `member.*` namespaces | Yes | Plus a separate `claimLinkModal.*`, recorded |
| D4 Land on `/groups/:id` with replace | Yes, after PR #26 | The design assumed `getMe()` runs on navigation; it runs only on mount |
| D5 Third badge and hint | Yes | |
| D6 Claim page order | Deviations recorded | Username not pre-filled; terminal screen now has wordmark and language switcher (`8b3ede5`) |
| D7 Public route placement | Yes | |

### Issues Found

**CRITICAL**
- **C1** Task 3.9 is open and Requirement 8 (walkthrough recorded before merge) is not met. The owner waived the gate; the change is already on `main`. The pre-merge timing can no longer be satisfied, so only the walkthrough against production, or an explicit spec amendment, can close it.
- **C2** Task 2.11 (owner-flow manual smoke) is open.
- **C3** Six further scenarios have no covering test: non-owner entry point hidden, re-issue warning, claim page with no session, group named before credentials, authenticated after claim, no hardcoded literal. The absence of component tests was an accepted decision, but no manual evidence replaced them.
- **C4** The ALREADY_CLAIMED scenario does not hold. `consumeClaimToken` sets `claimToken: null` on success (`apps/backend/src/services/invite.service.js:467`), so a later open or submit of the same link fails the token lookup and returns `INVALID_TOKEN` (lines 336-337, 402-403). The visitor reads "This link is not valid." instead of "already used, log in". `ALREADY_CLAIMED` is reachable only by concurrent submissions. The UI mapping is correct; the delta spec and backend disagree. The base spec only requires that reuse fail. Established by source inspection.

**WARNING**
- **W1** `claim.errors.NICKNAME_EXISTS` says the name "is already used in this group", but the backend also returns that code for a global collision with any credentialed user (`invite.service.js:418-423`). The claimer can get a factually wrong message.
- **W2** The task 3.9 error path expects ALREADY_CLAIMED when reopening a used link. A human will observe the INVALID_TOKEN copy instead (see C4).
- **W3** PR #26 has no regression test and is not recorded in apply-progress or design.
- **W4** TDD evidence is incomplete: PR1 RED/GREEN rows were overwritten by the topic-key upsert.
- **W5** UI files changed by this change have 0% coverage.
- **W6** The Engram `tasks` artifact is stale against `tasks.md` (4.1-4.3 unchecked in Engram, checked in the file).
- **W7** Three lint errors in changed files (pre-existing).

**SUGGESTION**
- `errorKeys.test.js` asserts key existence and two distinctions, but not the exact code-to-key mapping within a context, nor that `common.errorUnknown` exists in both locales.
- `ClaimLinkModal.handleCopy` shows "Copied!" even if the `execCommand` fallback returns false.
- `loadGroup()` sets page-level `loading`, so create/rename likely remounts the member panel behind a full-screen spinner.
- `refreshUser()` sets `user` before navigation, so the "signed in as" notice may flash on the claim page (not observed, inferred).

### Pending Manual Verification
| Task | Status | Result |
|------|--------|--------|
| 2.11 Owner flows | NOT PERFORMED | none |
| 3.9 Claim page success path | NOT PERFORMED | none |
| 3.9 Claim page error path | NOT PERFORMED | none |

### Verdict
**FAIL**

Tests and build pass, but two manual tasks are open, the claim-page merge gate was never met, several scenarios have no runtime evidence, and the ALREADY_CLAIMED scenario does not match backend behavior. Archive is blocked unless the owner explicitly amends the spec or accepts these items.
