# Archive Report: placeholder-members-ui

**Change name**: placeholder-members-ui
**Status**: PARTIAL — spec merged and report written; change folder move PENDING (see "Folder move")
**Archive date**: 2026-12-14
**Target folder**: `openspec/changes/archive/2026-12-14-placeholder-members-ui/`
**Artifact store**: hybrid (filesystem + Engram)
**Verify verdict consumed**: PASS WITH WARNINGS (0 CRITICAL, 8 WARNING, 7 SUGGESTION)

## Executive summary

The owner-side and public claim UI for placeholder members is implemented and shipped as three chained PRs (owner UI merged as PR #23, claim page merged as PR #24; PR #26 later fixed post-claim session refresh; the first PR of the chain is not numbered in the tasks artifact). Nine ADDED requirements from the delta spec were appended to the live `openspec/specs/placeholder-members/spec.md`; the eight pre-existing requirements were preserved untouched. Verification passed with no CRITICAL issues. Several warnings and follow-ups are carried forward below and are not blocking for closure.

## Engram observation IDs (traceability)

| Artifact | Topic key | Observation ID | Notes |
|---|---|---|---|
| Proposal | `sdd/placeholder-members-ui/proposal` | #720 | Filesystem copy authoritative |
| Spec | `sdd/placeholder-members-ui/spec` | #723 | Engram copy is PRE-amendment. The file `openspec/changes/placeholder-members-ui/specs/placeholder-members/spec.md` is authoritative and was used for the merge (verify warning W7) |
| Design | `sdd/placeholder-members-ui/design` | #724 | Summary; full artifact in `design.md` |
| Tasks | `sdd/placeholder-members-ui/tasks` | #726 | 29/29 complete, matches `tasks.md` |
| Verify report | `sdd/placeholder-members-ui/verify-report` | #736 | Re-verify superseding earlier FAIL; verdict PASS WITH WARNINGS |

Filesystem artifacts (archived with the folder): `proposal.md`, `design.md`, `tasks.md`, `verify-report.md`, `specs/placeholder-members/spec.md`, and this `archive-report.md`.

## Task completion gate

- `tasks.md` read in full: 29/29 tasks marked `[x]`, zero unchecked implementation tasks.
- No archive-time checkbox reconciliation was performed.
- Tasks 2.11 (owner flows) and 3.9 (claim page walkthrough) are checked on the owner's report. Per verify report, no detailed observations were recorded for either.

## Specs synced to the live tree

| Domain | Action | Details |
|---|---|---|
| `placeholder-members` | Updated | 9 ADDED requirements appended; 0 modified; 0 removed; 0 renamed. The 8 existing requirements (owner creates placeholder, within-group uniqueness, issue claim token, claim context validation, claim sets credentials, single-use token, no credential exposure) are preserved unchanged |

Requirements added (amended text used, including the 2026-12-14 owner decision that a used claim link returns `INVALID_TOKEN` with "link is not valid" copy):

1. Owner Entry Point to Create a Placeholder From the Group UI
2. Owner Entry Point to Rename an Unclaimed Placeholder
3. Owner Issues and Views a One-Time Claim Link
4. Public Claim Page Functions With No Session
5. Every Documented Claim-Flow Error Code Is Surfaced With Actionable, Localized Copy
6. Placeholders Are Visually Distinguishable From Credentialed Members
7. All New User-Facing Copy Is Fully Localized
8. Manual Verification of the Claim Page Is a Merge Gate

No requirement name in the delta collided with an existing requirement in the live spec, so no destructive merge was needed.

## Folder move

**Not performed by the archive executor.** The executor toolset has no move or delete capability (Read/Write/Edit/Glob and Engram only). The remaining move must be run by the operator from the repository root in PowerShell:

```powershell
Move-Item -LiteralPath 'E:\proyects\ElianApp\openspec\changes\placeholder-members-ui' -Destination 'E:\proyects\ElianApp\openspec\changes\archive\2026-12-14-placeholder-members-ui'
```

The target folder must not exist beforehand (it did not exist at archive time). This report lives inside the source folder, so it travels with the move.

## Verification summary (from verify-report #736)

- Backend: 17 files, 172 tests passed. Frontend: 11 files, 107 tests passed (note: `tasks.md` 4.1 records 7 files / 94 tests from an earlier run; the verify figures are the most recent and are the ones cited here). Build exit 0.
- Spec compliance: 8/26 compliant, 17 partial, 1 waived (Requirement 8 pre-merge gate), 0 untested, 0 failing.
- Owner-side mutation survivors show that most owner-side UI behavior has no render-level protection (see follow-ups).

## Open follow-ups (carried forward, not blocking archive)

1. **Untested owner-side UI behaviors** (verify W2, W5). Mutations that survived the suite: rename and claim-link offered to claimed members (R2, R3); create error resolved with wrong context; create and rename callbacks not invoked; placeholder badge and hint removed (R6); claim-link error swallowed; copy button no-op. Coverage is low on `MemberManagementPanel.jsx` (35.8% lines), `ClaimLinkModal.jsx` (54.8%), and `GroupDetailPage.jsx` (0%). Suggested: render tests for the claimed-member row, badge, create/rename submit paths, and the copy path.
2. **`NICKNAME_EXISTS` wording on claim** (verify W3). `claim.errors.NICKNAME_EXISTS` says the name is used "in this group", but the backend returns the same code for a collision with any credentialed user, which is not always within the group. Copy should be reviewed against the backend's actual collision scope.
3. **Hardcoded strings in `LanguageSwitcher`** (verify SUGGESTION). `aria-label="Select language"` is a literal shown on the claim page. Predates this change; out of scope here, but it contradicts the spirit of R7 on the claim page surface.
4. **Three pre-existing lint errors** (verify W6): `AuthContext.jsx:4`, `GroupDetailPage.jsx:14` and `:142`. All on symbols that predate this change.
5. **Related small items** (verify SUGGESTION): `ClaimLinkModal.handleCopy` shows "Copied!" even if the `execCommand` fallback fails; `errorKeys.test.js` does not assert the exact code-to-key mapping; `openspec/config.yaml` still declares `integration: false` and stale layer counts.

## Known risks and warnings carried into closure

- **Requirement 8 gate waived** (W1). The claim-page walkthrough was performed after PR #24 merged, by explicit owner decision. The owner's report has no detailed observations, and the error code actually observed is not recorded.
- **TDD evidence incomplete** (W4). PR1 TDD rows were lost to a topic-key upsert; verify-gap tests were written after the code (RED shown by mutation only).
- **Engram spec topic is stale** (W7). `sdd/placeholder-members-ui/spec` (#723) holds the pre-amendment summary. The OpenSpec file is the source of truth.
- **Deploy-side dependency**: `FRONTEND_URL` canonical value was signed off by the owner on 2026-12-14 (custom domain, no trailing slash). Recorded in `tasks.md` 4.3.
- **Staged cookie deletions** (W8, outside this change). `apps/backend/cookies.txt`, `cookies2.txt`, `cookies3.txt` appeared staged for deletion. They were left as-is per instruction, were not committed, and still hold token entries in git history. Must be reviewed before any commit on this branch.
- **Diff size**: 458 changed lines, 356 excluding the lockfile. Over the 400-line budget only because of the lockfile; delivery was chained across three PRs.

## Sign-off

Spec merge complete and verified against the delta. Verification verdict PASS WITH WARNINGS with zero CRITICAL issues. The change is closed in content; the SDD cycle is fully closed only after the folder move above is executed.
