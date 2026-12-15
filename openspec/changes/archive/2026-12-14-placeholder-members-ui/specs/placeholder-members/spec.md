# Delta for Placeholder Members

## ADDED Requirements

### Requirement: Owner Entry Point to Create a Placeholder From the Group UI

The frontend MUST provide an owner-only entry point, reachable from the group's member-management surface, that lets the owner create a placeholder member by supplying a display name only — no email or password field MUST be present on this form. The frontend MUST NOT show this entry point to a non-owner. On success, the new placeholder MUST appear in the group's member list without a page reload. The frontend MUST surface `NICKNAME_EXISTS` with copy that names the collision as scoped to this group (not a generic "name taken" message), and MUST surface `GROUP_FULL` with copy that states the 10-member cap has been reached and that placeholders count toward it.

#### Scenario: Owner creates a placeholder through the UI

- GIVEN the authenticated user is the owner of group 1, viewing the member-management surface
- WHEN the owner submits the create-placeholder form with display name "Carlos" and no email or password
- THEN the frontend calls `POST /groups/1/members/placeholder` with `{ nickName: "Carlos" }`, and on success "Carlos" appears in the group's member list without a page reload

#### Scenario: Create-placeholder entry point is not shown to a non-owner

- GIVEN the authenticated user is a member (not owner) of group 1
- WHEN that user views the member-management surface
- THEN no create-placeholder entry point is rendered for them

#### Scenario: NICKNAME_EXISTS on create names the collision as within-group

- GIVEN group 1 already has an active member named "Carlos"
- WHEN the owner submits the create-placeholder form with display name "Carlos"
- THEN the backend returns `{ code: "NICKNAME_EXISTS" }` and the frontend displays a message stating that name is already used by a member of this group, not a generic failure

#### Scenario: GROUP_FULL on create conveys that placeholders consume a slot

- GIVEN group 1 already has 10 current members (active or pending, placeholders or credentialed)
- WHEN the owner submits the create-placeholder form with a new display name
- THEN the backend returns `{ code: "GROUP_FULL" }` and the frontend displays a message stating the group has reached its 10-member limit and that a placeholder would use one of those slots

### Requirement: Owner Entry Point to Rename an Unclaimed Placeholder

The frontend MUST provide an owner-only rename action, reachable per-placeholder-row on the member-management surface, that is available only while the placeholder is unclaimed (no email set). The frontend MUST NOT offer this action once the placeholder has been claimed. The frontend MUST surface `NICKNAME_EXISTS` on rename with the same within-group-collision copy as on create.

#### Scenario: Owner renames an unclaimed placeholder

- GIVEN group 1 has an unclaimed placeholder member named "Carlos"
- WHEN the owner submits a rename of Carlos's row to "Carlitos"
- THEN the frontend calls `PATCH /groups/1/members/:userId/name` with `{ nickName: "Carlitos" }`, and on success the member list shows "Carlitos" without a page reload

#### Scenario: Rename action is unavailable once claimed

- GIVEN group 1 has a placeholder member who has already claimed their account (has a non-NULL email)
- WHEN the owner views that member's row on the member-management surface
- THEN no rename action is offered for that row

#### Scenario: NICKNAME_EXISTS on rename names the collision as within-group

- GIVEN group 1 has an unclaimed placeholder "Carlos" and a separate active member "Sofía"
- WHEN the owner submits a rename of Carlos's row to "Sofía"
- THEN the backend returns `{ code: "NICKNAME_EXISTS" }` and the frontend displays a message stating that name is already used by a member of this group

### Requirement: Owner Issues and Views a One-Time Claim Link

The frontend MUST provide an owner-only action, reachable per-placeholder-row, that issues a claim link for that placeholder. The frontend MUST display the raw link (or raw token) returned by the issue call exactly once, immediately after a successful issuance, with a copy affordance that is unmissable rather than a small or secondary control. Before the owner can trigger re-issuing a link for a placeholder that already has one outstanding, the frontend MUST state plainly that doing so invalidates the previously issued link. The frontend MUST NOT attempt to re-display, cache, or recover a previously issued raw token after that moment has passed (e.g. after a page reload) — consistent with the backend never returning it again. The frontend MUST surface `NOT_A_PLACEHOLDER` with copy stating the member already has an account and has nothing to claim, and MUST NOT offer the issue-link action for an already-claimed member's row in the first place.

#### Scenario: Owner issues a claim link and sees the raw token once

- GIVEN group 1 has an unclaimed placeholder member named "Carlos"
- WHEN the owner triggers "generate claim link" for Carlos's row
- THEN the frontend calls `POST /groups/1/members/:userId/claim-link`, receives `{ url, token, expiresAt }`, and displays the raw link with a copy affordance; the raw token is never shown again after the owner navigates away or reloads

#### Scenario: Re-issuing states the invalidation consequence before it happens

- GIVEN group 1's placeholder "Carlos" already has an outstanding, unexpired claim link
- WHEN the owner initiates issuing a new claim link for Carlos
- THEN the frontend states, before the new request is sent, that the previous link will stop working once the new one is issued

#### Scenario: NOT_A_PLACEHOLDER is surfaced if a claimed member somehow reaches the action

- GIVEN a member of group 1 already holds credentials (non-NULL email)
- WHEN an issue-claim-link request is attempted for that member
- THEN the backend returns `{ code: "NOT_A_PLACEHOLDER" }` and the frontend displays a message stating this member already has an account

#### Scenario: Issue-link action is not offered for an already-claimed member

- GIVEN group 1 has a member who has already claimed their account
- WHEN the owner views that member's row
- THEN no "generate claim link" action is offered for that row

### Requirement: Public Claim Page Functions With No Session

The frontend MUST serve `/claim/:token` as a public route, reachable and fully functional with no authenticated session and without being redirected to `/login`, regardless of whether the app's session-resolution check has finished running. On load, the page MUST validate the token (`GET /claims/:token`), and on success MUST display the target group's name before presenting the credential-entry form, and MUST explain in plain language what completing the form will do (attach the visitor's own email and password to this existing placeholder identity, preserving its history). The page MUST require `email`, `password`, and `nickName` on submission. On a successful claim, the visitor MUST end up authenticated (the session the backend establishes on success MUST be honored by the frontend with no separate login step).

#### Scenario: Claim page renders for a visitor with no session

- GIVEN a browser with no authentication cookie set, opening `/claim/:token` for a valid, unexpired, unused token
- WHEN the page loads
- THEN the frontend renders the claim page directly, without redirecting to `/login`, regardless of whether the app's own session check has resolved yet

#### Scenario: Claim page names the group and explains the action before asking for credentials

- GIVEN a valid, unexpired, unused claim token for placeholder "Carlos" in group "Roommates"
- WHEN the claim page validates the token successfully
- THEN the page displays "Roommates" as the target group and explains that submitting the form attaches the visitor's own credentials to Carlos's existing identity, preserving history, before the credential fields are the user's next required action

#### Scenario: Successful claim leaves the visitor authenticated

- GIVEN a visitor on the claim page submits valid `{ email, password, nickName }` for a valid, unused claim token
- WHEN the backend responds with success and sets its session cookie
- THEN the frontend treats the visitor as authenticated immediately, with no separate call to a login endpoint required

### Requirement: Every Documented Claim-Flow Error Code Is Surfaced With Actionable, Localized Copy

The frontend MUST handle all eight backend error codes relevant to the placeholder/claim flow — `NICKNAME_EXISTS`, `EMAIL_EXISTS`, `NOT_A_PLACEHOLDER`, `GROUP_FULL`, `ALREADY_CLAIMED`, `TOKEN_EXPIRED`, `INVALID_TOKEN`, `FORBIDDEN` — with a distinct, actionable, localized message per code rather than a single generic failure message. `GROUP_FULL` reaching the claim page (the group reached its cap between link issuance and claim submission, including a REMOVED member's reactivation hitting the cap) MUST be surfaced with copy that tells the unauthenticated claimer there is nothing they personally can do and that they should contact the group owner — not copy written for the owner's own context. `EMAIL_EXISTS` on the claim page MUST tell the claimer they already have an account under that email and should log in instead of registering a new one. `ALREADY_CLAIMED` MUST tell the claimer this link has already been used and point them to log in. The backend returns `ALREADY_CLAIMED` only to a concurrent submission that loses the race: a successful claim clears the token, so any later open or submit of a used link returns `INVALID_TOKEN`, and the "link is not valid" copy is the accepted outcome for that case (owner decision, 2026-12-14). `TOKEN_EXPIRED` MUST tell the claimer to ask the group owner for a new link. `INVALID_TOKEN` MUST tell the claimer the link is not valid. `FORBIDDEN` on an owner-only action MUST tell the acting user only the group owner can perform it.

#### Scenario: GROUP_FULL on the claim page points the claimer back at the owner

- GIVEN a claim token for a REMOVED member being reactivated via claim, and group 1 is now at its 10-member cap
- WHEN the claimer submits the claim form
- THEN the backend returns `{ code: "GROUP_FULL" }` and the frontend displays copy telling the claimer the group is full and that they should contact the group's owner, with no action the claimer themselves can take

#### Scenario: EMAIL_EXISTS on claim points to logging in instead

- GIVEN a claimer submits an email that already belongs to another registered user
- WHEN the claim request is submitted
- THEN the backend returns `{ code: "EMAIL_EXISTS" }` and the frontend tells the claimer they already have an account with that email and should log in instead

#### Scenario: ALREADY_CLAIMED on a concurrent submission tells the claimer to log in

- GIVEN two submissions of the same unused claim token are processed concurrently, and both pass the token lookup and credential checks before either commits
- WHEN the second submission attempts to write
- THEN the backend returns `{ code: "ALREADY_CLAIMED" }` for it and the frontend tells that visitor this link has already been used and directs them to log in

#### Scenario: A used claim link is reported as not valid

- GIVEN a claim token that has already been successfully consumed
- WHEN a visitor later opens or submits `/claim/:token` for that token
- THEN the backend returns `{ code: "INVALID_TOKEN" }` and the frontend tells the visitor the link is not valid

#### Scenario: TOKEN_EXPIRED tells the claimer to ask the owner for a new link

- GIVEN a claim token issued more than 24 hours ago
- WHEN a visitor opens `/claim/:token` for that token
- THEN the backend returns `{ code: "TOKEN_EXPIRED" }` and the frontend tells the visitor the link has expired and to ask the group owner for a new one

#### Scenario: INVALID_TOKEN tells the claimer the link is not valid

- GIVEN a token value that does not match any issued claim token
- WHEN a visitor opens `/claim/:token` for that value
- THEN the backend returns `{ code: "INVALID_TOKEN" }` and the frontend tells the visitor the link is not valid

#### Scenario: FORBIDDEN on an owner-only action names the owner requirement

- GIVEN a non-owner member somehow reaches a placeholder create, rename, or issue-link request
- WHEN that request is submitted
- THEN the backend returns `{ code: "FORBIDDEN" }` and the frontend displays a message stating only the group owner can perform this action

### Requirement: Placeholders Are Visually Distinguishable From Credentialed Members

Every member-list surface that renders both placeholder and credentialed members (at minimum the member-management surface) MUST render a visible indicator distinguishing a placeholder member (`email = NULL`) from a credentialed member, so the owner can identify at a glance which members still need a claim link issued to them. This requirement does not prescribe the visual treatment (badge, label, icon, or otherwise) — only that the distinction is observable without opening a per-member detail view.

#### Scenario: Owner can tell placeholders apart from credentialed members in the list

- GIVEN group 1 has a mix of credentialed members and unclaimed placeholder members
- WHEN the owner views the member-management surface
- THEN every placeholder row carries a visible indicator not present on credentialed-member rows

#### Scenario: Indicator disappears once a placeholder is claimed

- GIVEN group 1 has a placeholder member who has just completed a claim
- WHEN the owner views the member-management surface afterward
- THEN that member's row no longer carries the placeholder indicator and is shown the same way as other credentialed members

### Requirement: All New User-Facing Copy Is Fully Localized

Every user-facing string introduced by placeholder creation, rename, claim-link issuance, the claim page, and all eight error-code messages MUST be sourced through the app's i18next translation mechanism, with a complete, key-for-key counterpart in both the `en` and `es` locale resources. No new hardcoded literal user-facing string MUST ship in any of these surfaces, regardless of any pre-existing hardcoded-string gaps elsewhere in the codebase.

#### Scenario: Every new string has an English and Spanish translation

- GIVEN the full set of new keys introduced for placeholder creation, rename, claim-link issuance, the claim page, and the eight error codes
- WHEN the `en` and `es` locale resources are compared
- THEN every key introduced by this change exists in both files with no missing counterpart

#### Scenario: No hardcoded literal ships in the new claim page

- GIVEN the new claim page component
- WHEN its rendered user-facing text is inspected
- THEN every string the user can read is produced via the translation function, with none hardcoded in either language

### Requirement: Manual Verification of the Claim Page Is a Merge Gate

Because the claim page is the only screen a stranger opens with no session and the one that writes new credentials, and no automated component-level test coverage exists for it, a manual walkthrough of the claim page in a real logged-out browser session MUST be performed and its outcome recorded before this change is merged. The walkthrough MUST at minimum exercise: a successful claim ending in an authenticated session, and at least one representative error path (e.g. an expired or already-used token) rendering its specific message rather than a generic failure.

#### Scenario: Manual claim-page walkthrough is recorded before merge

- GIVEN the placeholder-members-ui change is otherwise complete
- WHEN the change is prepared for merge
- THEN a record exists (e.g. in the verify report) describing a manual, logged-out walkthrough of the claim page covering at least one success case and one error case, performed before the merge decision
