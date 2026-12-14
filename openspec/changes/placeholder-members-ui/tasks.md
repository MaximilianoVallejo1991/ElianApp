# Tasks: Placeholder Members — Frontend Surface

## Review Workload Forecast

| Field | Value |
|---|---|
| Estimated changed lines | ~700-750 (PR1 ~260, PR2 ~295, PR3 ~265) |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | PR1 → PR2 → PR3 |
| Delivery strategy | ask-on-risk |
| Chain strategy | feature-branch-chain |

Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: feature-branch-chain
400-line budget risk: High

### Suggested Work Units

| Unit | Goal | PR | Base | Notes |
|---|---|---|---|---|
| 1 | Pure utils + services + RED/GREEN tests | PR1 | tracker `feature/placeholder-members-ui` | No UI; verifiable via vitest alone |
| 2 | Owner UI: panel, `ClaimLinkModal`, `GroupDetailPage` wiring, `member.*` locales | PR2 | PR1 branch | Depends on PR1 |
| 3 | Public `ClaimPage` + route + `claim.*` locales | PR3 | PR2 branch | Highest risk: public, credential-writing, zero component tests — merge gated on §3.9 |

Tracker stays draft/no-merge until PR3 is reviewed; only the tracker merges to main.

## Phase 1: Foundation — utils, services, tests (PR1)

- [x] 1.1 RED `utils/__tests__/errorKeys.test.js`: every context×code → key present in en/es; `NICKNAME_EXISTS`/`GROUP_FULL` differ `placeholderCreate` vs `claim`; unknown/null/`VALIDATION_ERROR`/`UNKNOWN_ERROR` → `FALLBACK_KEY` [R5][D2]
- [x] 1.2 GREEN `utils/errorKeys.js`: `resolveErrorKey(code, context)`, 4 contexts, **9** codes incl. `VALIDATION_ERROR` fallback (corrected from spec's "eight") [R5][D2]
- [x] 1.3 RED `utils/__tests__/placeholderMembers.test.js`: `isPlaceholderMember` (null email→true, real email→false, `{}`/null→false); `validateClaimForm` rejects "Mamá"/"Carlos Pérez"/<3/>30/bad email/password<6 [discovered constraint]
- [x] 1.4 GREEN `utils/placeholderMembers.js`: `isPlaceholderMember`, `validateClaimForm` mirroring `consumeClaimSchema` 1:1 [R1][R4][discovered constraint]
- [x] 1.5 `services/api.js`: add `membershipService.addPlaceholder/renamePlaceholder/generateClaimLink`; add `claimService.validate/consume` [R1][R2][R3][R4]. **Deviation**: added `services/__tests__/placeholderClaim.api.test.js` (RED→GREEN, axios mocked via `vi.mock`) — not in the original plan, added per apply-time instruction to prove URL/method/body per service method.
- [x] 1.6 REFACTOR + verify: `pnpm --filter frontend exec vitest run` green (baseline 4 files/52 tests → **7 files/90 tests**, not 6 files, due to 1.5's added test file). Backend unchanged at 17 files/172 tests.

## Phase 2: Owner-side UI (PR2, base: PR1 branch)

- [x] 2.1 `MemberManagementPanel.jsx`: add `groupId` to props destructure (already passed at `GroupDetailPage.jsx:1422`, currently unread) [correction]
- [x] 2.2 Add name-only create-placeholder form, owner-gated, wired to new `onAddPlaceholder` prop [R1]
- [x] 2.3 Add per-row rename action, shown only while unclaimed (`isPlaceholderMember(member)` true), wired to `onRenamePlaceholder` [R2]
- [x] 2.4 Add per-row "generate claim link" action opening `ClaimLinkModal`; hidden once claimed [R3]
- [x] 2.5 Add `member.placeholder` badge (`bg-secondary/10 text-secondary`, text-only, no emoji) + `member.placeholderHint` in the email-line slot, both driven by `isPlaceholderMember` [R6][D5]
- [x] 2.6 Wire `NICKNAME_EXISTS`/`GROUP_FULL`/`FORBIDDEN` via `resolveErrorKey(code,'placeholderCreate'|'placeholderRename')` into the panel's existing error banner [R1][R2][R5]
- [x] 2.7 New `components/ClaimLinkModal.jsx` mirroring `InviteModal.jsx`: explicit "Issue link" button (no POST-on-mount), sticky `copied` (no 2500ms reset), two-button re-issue confirm mirroring `MemberManagementPanel.jsx:197-214` [D1][R3]
- [x] 2.8 Wire `NOT_A_PLACEHOLDER`/`FORBIDDEN` via `resolveErrorKey(code,'claimLink')` in `ClaimLinkModal` [R3][R5]
- [x] 2.9 `GroupDetailPage.jsx`: add `handleAddPlaceholder`/`handleRenamePlaceholder` (await service → `loadGroup()`), mirroring `handleRemoveMember` (lines 252-264); pass as new props to the panel [R1][R2][correction]
- [x] 2.10 `locales/{en,es}.json`: add `member.placeholder`, `member.placeholderHint`, `member.errors.{NICKNAME_EXISTS,GROUP_FULL,NOT_A_PLACEHOLDER,FORBIDDEN}`, `claimLinkModal.*` keys [R7][D3]. **Note**: `member.errors.*` already existed from PR1; this batch added `member.placeholder`/`placeholderHint`/`addPlaceholder*`/`rename*`/`generateClaimLink*` and the full `claimLinkModal.*` namespace (not `claim.*`, despite design.md's prose mentioning a `claim.doneCopied` key — kept PR2 self-contained and out of PR3's reserved `claim.*` namespace; flagged as an interpretive call).
- [ ] 2.11 Manual smoke in browser: create, rename, issue-link, re-issue warning; confirm no regression to remove/freeze/`InviteModal`. **NOT performed — requires a human in a real browser; this batch is an automated coding agent.** Must be done before PR2 merges.

## Phase 3: Public Claim Page (PR3, base: PR2 branch)

- [ ] 3.1 `App.jsx`: add `<Route path="/claim/:token" element={<ClaimPage/>}/>` above the `*` catch-all, beside `/login`,`/register`, outside `ProtectedRoute` [R4][D7]
- [ ] 3.2 New `pages/ClaimPage.jsx` step 0: spinner → `claimService.validate(token)`; on `INVALID_TOKEN`/`TOKEN_EXPIRED`/`ALREADY_CLAIMED` render terminal message, **no form** [R4][D6]
- [ ] 3.3 `ClaimPage.jsx` steps 1-4: wordmark + `LanguageSwitcher`, "{{nickName}}, you were added to {{groupName}}", what-this-does/history-preserved copy, form (nickName pre-filled editable → email → password), per design §6 order [R4][D6]
- [ ] 3.4 `ClaimPage.jsx`: client-side `validateClaimForm()` gate before submit (prevents opaque `VALIDATION_ERROR` reaching the user); on submit call `claimService.consume`, then `navigate('/groups/'+groupId,{replace:true})` [R4][discovered constraint][D4]
- [ ] 3.5 `ClaimPage.jsx`: "Sign in" link visible before submit (step 6); session notice gated on `!isLoading && user` warning that completing signs them out [D6]
- [ ] 3.6 Wire `EMAIL_EXISTS`/`ALREADY_CLAIMED`/`TOKEN_EXPIRED`/`INVALID_TOKEN`/`GROUP_FULL`/`VALIDATION_ERROR` via `resolveErrorKey(code,'claim')` [R5]
- [ ] 3.7 `locales/{en,es}.json`: add `claim.*` (greeting, explain, historyPreserved, fields, submit, signInPrompt, sessionNotice, `errors.{6 codes}`) + `common.errorUnknown` [R7][D3]
- [ ] 3.8 Extend 1.1's `errorKeys` test (or add a locale-completeness test) asserting every `claim.*` key exists in both `en.json`/`es.json` [R7]
- [ ] 3.9 **MERGE GATE — manual walkthrough, real logged-out browser, mobile viewport.** Steps: (a) open a valid unused link, complete the form, confirm landing authenticated on `/groups/:id`; (b) open an expired or already-used token, confirm its specific message renders with no form. Record both outcomes verbatim in the `sdd-verify` report — not a commit message [R8]

## Phase 4: Final Verification

- [ ] 4.1 `pnpm --filter frontend exec vitest run`: confirm 4→6 files pass; backend stays 17 files/172 tests unchanged
- [ ] 4.2 Diff `en.json`/`es.json`: confirm key-for-key parity for every new namespace [R7]
- [ ] 4.3 Confirm `FRONTEND_URL` deploy-side sign-off is recorded before PR3 merges (outside this repo, non-blocking for implementation)
