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

### Requirement: Issue Single-Use Claim Token for a Placeholder

The system MUST allow the group owner to issue a claim token bound to exactly one specific placeholder `User`. The claim token mechanism MUST be distinct from the existing multi-use, 7-day group invite token — it MUST be single-use and MUST NOT grant access to any placeholder other than the one it was issued for.

#### Scenario: Owner issues a claim token for a placeholder

- GIVEN placeholder user "Carlos" exists in group 1 and is unclaimed
- WHEN owner requests a claim token for Carlos
- THEN system issues a token bound only to Carlos's `User.id`

### Requirement: Claim Sets Claimer-Chosen Credentials on the Same User Row

The system MUST allow the holder of a valid, unused claim token to set an `email` and `password` of their own choosing. The system MUST write these credentials onto the SAME existing `User` row the token is bound to — it MUST NOT create a new `User` row. The group owner MUST NOT see, set, or pre-fill the claimed credentials at any point. All data previously linked to that `User.id` — expenses paid, expense splits, payments, and expense items — MUST remain attached and unchanged after a successful claim.

#### Scenario: Successful claim preserves prior history

- GIVEN placeholder "Carlos" (`User.id = 7`) has existing expense splits and payments recorded under `userId = 7`
- WHEN the claimer submits a valid unused claim token with `{ email: "carlos@example.com", password: "ChosenPass1" }`
- THEN `User.id = 7` gains the submitted email and hashed password, and all prior expense splits, payments, and expense items remain linked to `userId = 7` unchanged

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
