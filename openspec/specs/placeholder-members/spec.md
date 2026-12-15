# Placeholder Members Specification

## Purpose

Defines credential-less "placeholder" group members — real `User` rows created with no email and no password — and the single-use claim flow that lets the claimed person attach their own real credentials to that same identity without losing any history.

## Requirements

### Requirement: Owner Creates Placeholder Member

The system MUST allow only the group owner to create a placeholder member by supplying a display name and nothing else — no email, no password, no invite token. The system MUST create the placeholder as a `User` row with `email = NULL` and no password hash set. Whether a placeholder counts toward `MAX_GROUP_MEMBERS` is determined by design and MAY be resolved either way without invalidating this requirement.

#### Scenario: Owner creates a placeholder by name only

- GIVEN authenticated user is owner of group 1
- WHEN owner submits an owner-only placeholder-creation request with `{ displayName: "Carlos" }` and no email or password
- THEN system creates a `User` row with `email = NULL`, no password hash, and an ACTIVE `GroupMember` record in group 1

#### Scenario: Non-owner cannot create a placeholder

- GIVEN authenticated user is member (not owner) of group 1
- WHEN user submits the placeholder-creation request
- THEN system returns HTTP 403 with `{ code: "FORBIDDEN" }`

### Requirement: Placeholder Display Name Is Unique Within a Group

The system MUST reject the creation of a placeholder member whose display name collides with the display name of another current member of the SAME group — regardless of whether that other member is a credentialed account or another placeholder. "Current member" means a `GroupMember` whose status is counted toward `MAX_GROUP_MEMBERS` (ACTIVE or PENDING), so this rule stays consistent with the member-cap rule and never diverges from it. The system MUST return HTTP 400 with `{ code: "NICKNAME_EXISTS" }` when this collision is detected. This uniqueness rule is scoped to ONE group only — the system MUST NOT reject the same display name when it is already in use in a DIFFERENT group; cross-group repetition of a display name (e.g. "Mamá" in two separate groups) remains explicitly allowed and MUST continue to work, since it is the entire reason the underlying `nickName` uniqueness constraint is scoped to credentialed rows rather than applied globally. The same rule applies when an owner renames an existing placeholder (see `group-membership`'s rename behavior): the new name MUST be rejected under the same within-group collision check, except that a member being renamed MUST NOT be compared against itself. The same rule ALSO applies to the claimer-chosen `nickName` submitted during a claim (see "Claim Sets Claimer-Chosen Credentials on the Same User Row" below): a claim MUST be rejected under the same within-group collision check, except that the claiming member MUST NOT be compared against itself — claiming under the placeholder's own current name MUST NOT be treated as a collision.

#### Scenario: Claim is rejected when the chosen nickName collides with another active member of the same group

- GIVEN group 1 has placeholder "Carlos" (unclaimed) and a separate ACTIVE member already named "Sofía"
- WHEN the claimer submits a valid unused claim token for Carlos with `{ email: "carlos@example.com", password: "ChosenPass1", nickName: "Sofía" }`
- THEN system returns HTTP 400 with `{ code: "NICKNAME_EXISTS" }` and no credentials are written

#### Scenario: Claiming under the placeholder's own current name is not a self-collision

- GIVEN group 1 has placeholder "Carlos" (unclaimed), with no other member named "Carlos" in that group
- WHEN the claimer submits a valid unused claim token for Carlos with `{ email: "carlos@example.com", password: "ChosenPass1", nickName: "Carlos" }`
- THEN system completes the claim normally, HTTP 200 — Carlos's own current name is never compared against itself

#### Scenario: Owner cannot create a second placeholder with the same name already used by an active placeholder in the group

- GIVEN group 1 has an ACTIVE placeholder member named "Carlos"
- WHEN owner submits an owner-only placeholder-creation request with `{ displayName: "Carlos" }` for group 1
- THEN system returns HTTP 400 with `{ code: "NICKNAME_EXISTS" }` and no `User` row or `GroupMember` record is created

#### Scenario: Owner cannot create a placeholder with the same name already used by a credentialed member in the group

- GIVEN group 1 has an ACTIVE credentialed member named "Carlos"
- WHEN owner submits an owner-only placeholder-creation request with `{ displayName: "Carlos" }` for group 1
- THEN system returns HTTP 400 with `{ code: "NICKNAME_EXISTS" }` and no `User` row or `GroupMember` record is created

#### Scenario: The same display name is still allowed in a different group

- GIVEN group 1 has an ACTIVE member named "Mamá"
- WHEN owner of group 2 (a different group) submits an owner-only placeholder-creation request with `{ displayName: "Mamá" }` for group 2
- THEN system creates the placeholder normally in group 2, HTTP 201, even though "Mamá" already exists in group 1

#### Scenario: A removed member's former name does not block a new placeholder

- GIVEN group 1 previously had a member named "Carlos" whose `GroupMember` status is now REMOVED
- WHEN owner submits an owner-only placeholder-creation request with `{ displayName: "Carlos" }` for group 1
- THEN system creates the placeholder normally, since a REMOVED member is not a current member for this rule

### Requirement: Issue Single-Use Claim Token for a Placeholder

The system MUST allow the group owner to issue a claim token bound to exactly one specific placeholder `User`. The claim token mechanism MUST be distinct from the existing multi-use, 7-day group invite token — it MUST be single-use and MUST NOT grant access to any placeholder other than the one it was issued for.

The system MUST reject issuing a claim token for a member who already holds credentials. A member with an `email` or a password hash has an account already and has nothing to claim, so the system MUST return HTTP 400 with `{ code: "NOT_A_PLACEHOLDER" }` at issue time rather than minting a token that could only ever fail at claim time.

#### Scenario: Owner issues a claim token for a placeholder

- GIVEN placeholder user "Carlos" exists in group 1 and is unclaimed
- WHEN owner requests a claim token for Carlos
- THEN system issues a token bound only to Carlos's `User.id`

#### Scenario: Owner cannot issue a claim token for an already-credentialed member

- GIVEN group 1 has member "Sofía" who holds a real account (email and password set)
- WHEN owner requests a claim token for Sofía
- THEN system returns HTTP 400 with `{ code: "NOT_A_PLACEHOLDER" }` and no claim token is written to her row

### Requirement: Validating a Claim Token Returns the Target Group's Context

The system MUST allow any caller — no authentication required — to validate a claim token and receive enough information to render which group the claimer is being asked to join. A claim link is typically opened by someone with no session, relayed over a channel like WhatsApp, who otherwise has no way to tell which group the link is for. Validation MUST return the placeholder's `userId` and `nickName`, PLUS the `groupId` and `groupName` of the group the placeholder belongs to, resolved through the placeholder's own `GroupMember` record — the SAME resolution the claim-consumption flow uses below, so the two never disagree on which group a placeholder belongs to. This mirrors the already-established pattern of exposing group identity to an unauthenticated token holder (see the `user-auth` invite-token validation requirement, which already returns `{ groupId, groupName, currency }`).

#### Scenario: Validating a claim token returns the placeholder's group

- GIVEN placeholder "Carlos" (unclaimed) belongs to group 1, named "Roommates"
- WHEN a caller with no session validates Carlos's claim token
- THEN system returns `{ userId, nickName: "Carlos", groupId: <group 1 id>, groupName: "Roommates" }`

#### Scenario: Unknown or expired token is rejected at validation time

- GIVEN no valid, unused claim token matches the submitted value, or the matching token has expired
- WHEN a caller validates that value
- THEN system rejects the request and exposes no group or placeholder information

### Requirement: Claim Sets Claimer-Chosen Credentials on the Same User Row

The system MUST allow the holder of a valid, unused claim token to set an `email`, `password`, AND `nickName` of their own choosing — all three are REQUIRED on the claim request, since claiming moves the row into the credentialed-only `nickName` uniqueness set (see "Placeholder Display Name Is Unique Within a Group" above) and an unvalidated carry-over `nickName` could otherwise raise a raw uniqueness-constraint error mid-claim. The system MUST write these credentials onto the SAME existing `User` row the token is bound to — it MUST NOT create a new `User` row. The group owner MUST NOT see, set, or pre-fill the claimed credentials at any point. All data previously linked to that `User.id` — expenses paid, expense splits, payments, and expense items — MUST remain attached and unchanged after a successful claim. The system MUST reject the claim with `{ code: "EMAIL_EXISTS" }` before writing anything if the submitted email already belongs to another `User` row.

On a successful claim, the system MUST authenticate the claimer immediately — issuing the same session cookie `POST /auth/register` sets on a new registration — rather than leaving them to submit a login separately. The claimer just created credentials of their own choosing; requiring a second round trip through `POST /auth/login` reads as the claim having failed. The system MUST NOT issue this session on any claim failure path (expired token, already claimed, `EMAIL_EXISTS`, `NICKNAME_EXISTS`, `GROUP_FULL`) — a failed claim MUST NOT hand out a session.

#### Scenario: Successful claim preserves prior history

- GIVEN placeholder "Carlos" (`User.id = 7`) has existing expense splits and payments recorded under `userId = 7`
- WHEN the claimer submits a valid unused claim token with `{ email: "carlos@example.com", password: "ChosenPass1", nickName: "carlos_real" }`
- THEN `User.id = 7` gains the submitted email, hashed password, and nickName, and all prior expense splits, payments, and expense items remain linked to `userId = 7` unchanged

#### Scenario: A successful claim authenticates the claimer immediately

- GIVEN placeholder "Carlos" has a valid, unused claim token
- WHEN the claimer submits that token with `{ email: "carlos@example.com", password: "ChosenPass1", nickName: "carlos_real" }`
- THEN system sets the same session cookie `POST /auth/register` sets, and the claimer is authenticated without a separate `POST /auth/login` call

#### Scenario: A failed claim never issues a session

- GIVEN a claim request would fail with any claim error code (expired token, already claimed, `EMAIL_EXISTS`, `NICKNAME_EXISTS`, or `GROUP_FULL`)
- WHEN the claimer submits that request
- THEN system returns the corresponding error and sets no session cookie

#### Scenario: Claimed user can now log in

- GIVEN "Carlos" has completed the claim with `email: "carlos@example.com"` and a chosen password
- WHEN Carlos submits `POST /auth/login` with that email and password
- THEN system authenticates successfully, per the `user-auth` login requirement

### Requirement: Claim Token Is Single-Use

The system MUST consume (invalidate) a claim token immediately upon a successful claim. A second attempt to use the same token — whether from the same or a different caller — MUST fail, even though the first attempt already succeeded.

#### Scenario: Second use of a consumed claim token fails

- GIVEN a claim token was already used successfully to claim placeholder "Carlos"
- WHEN a second request submits the same token value with any credentials
- THEN system returns an error indicating the token is invalid or already used, and no credentials are changed

#### Scenario: Unknown or expired token is rejected

- GIVEN no valid, unused claim token matches the submitted value
- WHEN a claim request is submitted with that value
- THEN system rejects the request without creating or modifying any `User` row

### Requirement: No Endpoint Exposes or Resets Another User's Credentials

The system MUST NOT provide any endpoint through which the group owner, or any member other than the account holder themselves, can view, set, or reset another user's email or password — including a placeholder's. The claim flow is the ONLY path that sets a placeholder's initial credentials, and it MUST be initiated and completed by the person claiming, not by the owner.

#### Scenario: Owner cannot directly set a placeholder's credentials

- GIVEN placeholder "Carlos" exists, unclaimed, in group 1
- WHEN owner attempts to call any endpoint supplying an email/password for Carlos directly (not via a claim token the claimer submits)
- THEN no such endpoint exists; the request is rejected or routed to the owner-only placeholder-creation/claim-token-issuance requirements above, neither of which accepts or returns credential values for another user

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
