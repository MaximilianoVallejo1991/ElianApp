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
