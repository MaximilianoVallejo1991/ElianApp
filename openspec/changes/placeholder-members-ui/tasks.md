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
  - **STATUS 2026-12-14: still NOT performed. PR #23 was merged anyway by explicit owner decision.** Verification is now pending against production rather than pre-merge.

## Phase 3: Public Claim Page (PR3, base: PR2 branch)

- [x] 3.1 `App.jsx`: add `<Route path="/claim/:token" element={<ClaimPage/>}/>` above the `*` catch-all, beside `/login`,`/register`, outside `ProtectedRoute` [R4][D7]
- [x] 3.2 New `pages/ClaimPage.jsx` step 0: spinner → `claimService.validate(token)`; on `INVALID_TOKEN`/`TOKEN_EXPIRED`/`ALREADY_CLAIMED` render terminal message, **no form** [R4][D6]
- [x] 3.3 `ClaimPage.jsx` steps 1-4: wordmark + `LanguageSwitcher`, "{{nickName}}, you were added to {{groupName}}", what-this-does/history-preserved copy, form (nickName → email → password), per design §6 order. **Deviation**: nickName starts **empty**, not pre-filled, and carries no adjacent explanatory paragraph — explicit apply-time user decision overriding design.md §6/this file's original "pre-filled editable" wording (recorded in apply-progress) [R4][D6]
- [x] 3.4 `ClaimPage.jsx`: client-side `validateClaimForm()` gate before submit (prevents opaque `VALIDATION_ERROR` reaching the user); on submit call `claimService.consume`, then `navigate('/groups/'+groupId,{replace:true})` [R4][discovered constraint][D4]
- [x] 3.5 `ClaimPage.jsx`: "Sign in" link visible before submit (step 6, rendered unconditionally in the form state, i.e. before `EMAIL_EXISTS` can occur); session notice gated on `!isLoading && user` warning that completing signs them out [D6]
- [x] 3.6 Wire `EMAIL_EXISTS`/`ALREADY_CLAIMED`/`TOKEN_EXPIRED`/`INVALID_TOKEN`/`GROUP_FULL`/`VALIDATION_ERROR` via `resolveErrorKey(code,'claim')` [R5]
- [x] 3.7 `locales/{en,es}.json`: added `claim.*` (greeting, explainAction, historyPreserved, `fields.*`, submit, submitting, sessionNotice, `validation.*`, `errors.{6 codes}` — the error codes already existed from PR1). Reused existing `auth.haveAccount`/`auth.signIn` for the sign-in footer instead of new `signInPrompt`/`signInLink` keys (DRY — same English/Spanish wording was already correct) [R7][D3]
- [x] 3.8 Extended 1.1's `errorKeys.test.js` with a `claim.validation.* locale completeness` block asserting all 4 keys exist in both `en.json`/`es.json` — RED confirmed (4 failures) before adding the locale keys, GREEN confirmed after [R7]
- [ ] 3.9 **MERGE GATE — NOT DONE. Requires a human in a real, logged-out browser on a mobile viewport. Must be performed before this PR merges.**
  - **STATUS 2026-12-14: still NOT DONE. PR #24 was merged anyway by explicit owner decision, waiving spec Requirement 8's pre-merge gate.** The public claim page therefore reached production with neither automated nor manual verification. The walkthrough below is unchanged and should be executed against production as soon as possible — it remains the only verification this screen can receive.

  **Success path:**
  1. As the group owner, issue a claim link for an unclaimed placeholder member (`ClaimLinkModal`) and copy it.
  2. Open a fresh private/incognito window (no cookies) — or a different device — and paste the link to load `/claim/:token`.
  3. Confirm: a spinner shows briefly, then the page renders the `ElianApp` wordmark, the language switcher, the greeting naming the placeholder's current name and the group, the two explanatory sentences, and a form with Username / Email / Password fields plus a "Sign in" link already visible.
  4. Fill in a username (letters/numbers/underscore, 3-30 chars), a new email not already registered, and a password of 6+ characters. Submit.
  5. Confirm the browser navigates to `/groups/:id` for the correct group, and the page renders as an authenticated member with no login prompt and no redirect to `/login`.
  6. Confirm the previously-placeholder member's row in the owner's member panel no longer shows the "Placeholder" badge/hint.

  **Error path (pick one):**
  1. Re-open the same claim link used above (now `ALREADY_CLAIMED`) — or, with a 24h+ old token if available, `TOKEN_EXPIRED` — in a fresh logged-out window.
  2. Confirm the page shows **only** the terminal error message (matching the specific code's copy) and a "Sign in" link — **no spinner-then-form, no credential fields at all**, and no wordmark/language switcher (design §6 places the terminal branch before step 1 — flag to the reviewer if this reads as broken rather than intentional on a real phone screen).

  Record both outcomes verbatim (pass/fail + what was observed) in the `sdd-verify` report. **Do not mark this task `[x]` until a human has performed it and that record exists.**

## Phase 4: Final Verification

- [x] 4.1 `pnpm --filter frontend exec vitest run`: confirm 4→6 files pass; backend stays 17 files/172 tests unchanged
  - VERDICT: PASS. Frontend 7 files / 94 tests (the 4→6 estimate was low — PR1 added a services test file beyond plan, PR3 added locale-completeness assertions). Backend 17 files / 172 tests, unchanged. Zero regressions.
- [x] 4.2 Diff `en.json`/`es.json`: confirm key-for-key parity for every new namespace [R7]
  - VERDICT: PASS. Every new key exists in both files. The single orphan across the whole file is `expense.splitByExact` (es-only), which predates this change and is out of scope. Register also corrected to match the app's voice — Spanish voseo, English direct (`en.json` is back to the one pre-existing "Please").
- [x] 4.3 Confirm `FRONTEND_URL` deploy-side sign-off is recorded before PR3 merges (outside this repo, non-blocking for implementation)
  - VERDICT: SIGNED OFF by the project owner on 2026-12-14. Vercel serves two verified production domains: `elianapp.emmesoft.com.ar` (custom) and `elianapp.vercel.app` (default alias).
  - `FRONTEND_URL` takes ONE canonical value — the custom domain, no trailing slash — because it is interpolated as `${baseUrl}/claim/${token}` (`invite.service.js:303`) and also builds password-reset (`auth.controller.js:95`) and invite links (`invite.service.js:65`).
  - `CORS_ORIGIN` takes BOTH, comma-separated: `allowedOrigins` is split on commas (`index.js:27`) and compared with an exact `includes(origin)` match, so each entry needs its scheme and no trailing slash or path.
