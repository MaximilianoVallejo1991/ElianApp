## Verification Report

**Change**: placeholder-members-ui
**Version**: delta spec `specs/placeholder-members/spec.md` (ADDED requirements, amended 2026-12-14)
**Mode**: Strict TDD
**Verified at**: branch `test/placeholder-ui-verify-gaps` @ `b0d769f` plus uncommitted tests, devDependencies, spec and tasks edits, 2026-12-14
**Artifact store**: hybrid
**Supersedes**: the earlier FAIL report (`main` @ `083d7a3`)

### Completeness
| Metric | Value |
|--------|-------|
| Tasks total | 29 |
| Tasks complete | 29 |
| Tasks incomplete | 0 |

Tasks 2.11 and 3.9 rest on the owner's report (see "Manual Verification"). This verification did not perform or simulate them.

### Build & Tests Execution
**Build**: Passed (`pnpm -r run build`, exit 0; 458 modules; non-blocking CSS selector and chunk-size warnings)

**Tests**: 279 passed, 0 failed, 0 skipped
```text
pnpm --filter backend test   -> 17 files, 172 tests passed (exit 0)
pnpm --filter frontend test  -> 11 files, 107 tests passed (exit 0)
```

**Coverage**: see "Changed File Coverage" (configured threshold: 0)

### Adversarial Review of the New Tests
Each mutation was applied to production code, the full frontend suite was run, and the file was restored.

| Mutation | Result |
|----------|--------|
| Owner gate removed | Killed |
| Re-issue warning removed | Killed |
| Re-issue confirm bypassed | Killed |
| First-issue warning removed | Killed |
| Claim route wrapped in `ProtectedRoute` | Killed |
| Claim page redirects to `/login` when the session resolves empty | Killed |
| Claim explanation removed | Killed |
| Claim explanation moved below the form | Killed |
| `refreshUser()` removed (PR #26 regression) | Killed |
| Literal submit label | Killed |
| Literal email placeholder | Killed |
| Rename and claim-link offered to claimed members | **Survived** |
| Create error resolved with the wrong context | **Survived** |
| Create never calls its callback | **Survived** |
| Rename never calls its callback | **Survived** |
| Placeholder badge and hint removed | **Survived** |
| Claim-link error swallowed | **Survived** |
| Copy button does nothing | **Survived** |

The six scenarios the new tests target are genuinely asserted. The survivors show that most owner-side UI behavior has no render-level protection.

The `services/api` mock does not hide a redirect: the real response interceptor only maps errors and never navigates.

### TDD Compliance
| Check | Result | Details |
|-------|--------|---------|
| TDD evidence reported | Partial | Verify-gap and locale rows exist; PR1 rows were lost to a topic-key upsert |
| All testable tasks have tests | Partial | Utils and services have tests; owner UI tasks are only partly covered |
| RED confirmed | Yes, by mutation | Tests were written after the code; the claimed mutation failures reproduce |
| GREEN confirmed | Yes | 279/279 pass |
| Triangulation adequate | Partial | "Group named before credentials" and "authenticated after claim" are single cases |
| Safety net for modified files | Yes | 94/94 recorded for the verify-gap batch; no production file changed |

### Test Layer Distribution
| Layer | Tests | Files | Tools |
|-------|-------|-------|-------|
| Unit | 42 | 3 | Vitest |
| Integration | 13 | 4 | Vitest, React Testing Library, jsdom |
| E2E | 0 | 0 | not installed |
| **Total** | **55** | **7** | |

`openspec/config.yaml` still declares `integration: false`.

### Changed File Coverage
| File | Line % | Branch % | Rating |
|------|--------|----------|--------|
| `utils/errorKeys.js` | 100 | 100 | Excellent |
| `utils/placeholderMembers.js` | 100 | 100 | Excellent |
| `pages/ClaimPage.jsx` | 100 | 90.47 | Excellent |
| `App.jsx` | 75 | 50 | Low |
| `context/AuthContext.jsx` | 57.69 | 0 | Low |
| `components/ClaimLinkModal.jsx` | 54.83 | 83.33 | Low |
| `components/MemberManagementPanel.jsx` | 35.8 | 46.03 | Low |
| `services/api.js` (whole file) | 23.94 | 15.38 | Low |
| `pages/GroupDetailPage.jsx` | 0 | 0 | Low |

### Assertion Quality
No tautologies, ghost loops, type-only assertions or CSS class assertions. The loop in `ClaimPage.test.jsx` iterates a non-empty literal array. The `toEqual([])` literal checks are proven to detect literals by mutation.
**Assertion quality**: 0 CRITICAL, 0 WARNING

### Quality Metrics
**Linter**: 3 errors in changed files (`AuthContext.jsx:4`, `GroupDetailPage.jsx:14` and `:142`), all on symbols that predate this change. New test files are clean.
**Type checker**: Not applicable (plain JavaScript).

### Spec Compliance Matrix
PARTIAL means a passing test covers the pure logic, request shape or backend behavior, but not the whole client-observable scenario.

| Requirement | Scenario | Covering test | Result |
|-------------|----------|---------------|--------|
| R1 | Owner creates through the UI | `placeholderClaim.api.test.js` | PARTIAL |
| R1 | Entry point hidden from non-owner | `MemberManagementPanel.test.jsx` | COMPLIANT |
| R1 | NICKNAME_EXISTS on create | `errorKeys.test.js` | PARTIAL |
| R1 | GROUP_FULL on create | `errorKeys.test.js`, `membership.service.test.js` | PARTIAL |
| R2 | Owner renames | `placeholderClaim.api.test.js` | PARTIAL |
| R2 | Unavailable once claimed | `placeholderMembers.test.js` | PARTIAL |
| R2 | NICKNAME_EXISTS on rename | `errorKeys.test.js` | PARTIAL |
| R3 | Issue and see once | `ClaimLinkModal.test.jsx`, API test | PARTIAL (copy affordance and non-redisplay untested) |
| R3 | Invalidation stated before re-issue | `ClaimLinkModal.test.jsx` | COMPLIANT |
| R3 | NOT_A_PLACEHOLDER surfaced | `errorKeys.test.js`, `invite.service.test.js` | PARTIAL |
| R3 | Action not offered when claimed | `placeholderMembers.test.js` | PARTIAL |
| R4 | Renders with no session | `claimFlow.test.jsx` (2 cases) | COMPLIANT |
| R4 | Names group and explains before credentials | `ClaimPage.test.jsx` | COMPLIANT |
| R4 | Successful claim leaves visitor authenticated | `claimFlow.test.jsx`, `invite.controller.test.js` (cookie) | COMPLIANT |
| R5 | GROUP_FULL on claim | `errorKeys.test.js`, `invite.service.test.js` | PARTIAL |
| R5 | EMAIL_EXISTS on claim | `ClaimPage.test.jsx`, `invite.service.test.js` | COMPLIANT |
| R5 | ALREADY_CLAIMED on concurrent submission | `claim-concurrency.test.js`, `errorKeys.test.js` | PARTIAL |
| R5 | Used link reported as not valid | `invite.service.test.js` (token cleared; unknown token), `errorKeys.test.js` | PARTIAL |
| R5 | TOKEN_EXPIRED | `ClaimPage.test.jsx`, `invite.service.test.js` | COMPLIANT |
| R5 | INVALID_TOKEN | `errorKeys.test.js`, `invite.service.test.js` | PARTIAL |
| R5 | FORBIDDEN on owner action | `errorKeys.test.js`, service tests | PARTIAL |
| R6 | Distinguishable in list | `placeholderMembers.test.js` | PARTIAL |
| R6 | Disappears once claimed | `placeholderMembers.test.js` | PARTIAL |
| R7 | en/es counterparts | `errorKeys.test.js` (error and validation keys only) | PARTIAL |
| R7 | No hardcoded literal on claim page | `ClaimPage.test.jsx` | COMPLIANT |
| R8 | Walkthrough recorded before merge | manual | NOT MET as written (gate waived by owner) |

**Compliance summary**: 8/26 compliant, 17 partial, 1 waived, 0 untested, 0 failing.

### Correctness (Static Evidence)
| Requirement | Status | Notes |
|-------------|--------|-------|
| R1-R4, R6, R7 | Implemented | No production code changed since the previous report |
| R5 | Implemented | The amended text matches `consumeClaimToken`: success clears `claimToken`; only a racing submission gets `ALREADY_CLAIMED` |
| R8 | Waived | Walkthrough performed after merge |

### Coherence (Design)
| Decision | Followed? | Notes |
|----------|-----------|-------|
| D1, D2, D3, D5, D7 | Yes | Plus a recorded `claimLinkModal.*` namespace |
| D4 Land on `/groups/:id` with replace | Yes, after PR #26 | Now protected by a regression test |
| D6 Claim page order | Deviations recorded | Username not pre-filled; terminal screen has wordmark and language switcher |

### Manual Verification (reported by the project owner, 2026-12-14)
| Task | Status | Detail |
|------|--------|--------|
| 2.11 Owner flows | Performed, passed | No detailed observations reported |
| 3.9 Claim page success path | Performed, passed | No detailed observations reported |
| 3.9 Claim page error path | Performed, passed | No detailed observations reported; which error code was seen is not recorded |

The pre-merge gate of Requirement 8 was waived when PR #24 was merged. The later walkthrough does not change that.

### Issues Found
**CRITICAL**: None

**WARNING**
- **W1** Requirement 8 was not met as written: the walkthrough happened after merge. Accepted by owner waiver; the record also lacks observations.
- **W2** 17 scenarios are only partially covered. Seven production mutations survived the suite, including offering rename and claim-link on claimed members (R2, R3) and removing the placeholder badge (R6). Rated WARNING rather than CRITICAL because each has a passing partial test; a strict reading of "compliant only with a covering runtime test" would not accept them.
- **W3** `claim.errors.NICKNAME_EXISTS` says the name is used "in this group", but the backend also returns that code for a collision with any credentialed user. Carried over.
- **W4** TDD evidence is incomplete for PR1, and the verify-gap tests were written after the code (RED shown by mutation).
- **W5** Low coverage on `MemberManagementPanel.jsx`, `ClaimLinkModal.jsx` and `GroupDetailPage.jsx`.
- **W6** Three pre-existing lint errors in changed files.
- **W7** The Engram `spec` topic holds the pre-amendment summary; only the OpenSpec file has the amendment.
- **W8** Outside this change: deletions of `apps/backend/cookies.txt`, `cookies2.txt` and `cookies3.txt` appeared staged in the index during this verification. This verification did not stage them. Check before committing this branch. The files contain token entries and remain in git history.

**SUGGESTION**
- Add render tests for the claimed-member row, the placeholder badge and the create/rename submit paths.
- `errorKeys.test.js` does not assert the exact code-to-key mapping.
- Requirement 8 still says no component-level tests exist, which is no longer true.
- `openspec/config.yaml` testing layers and counts are stale.
- `LanguageSwitcher`, shown on the claim page, hardcodes `aria-label="Select language"`; the literal test excludes it. Predates this change.
- `ClaimLinkModal.handleCopy` shows "Copied!" even if the `execCommand` fallback fails.
- The diff is 458 changed lines (356 without the lockfile), over the 400-line review budget only because of the lockfile.

### Verdict
**PASS WITH WARNINGS**

Tests and build pass, all 29 tasks are complete, no scenario is untested or failing, and the earlier four CRITICAL items are closed by new tests, the spec amendment and the owner-reported walkthroughs.
