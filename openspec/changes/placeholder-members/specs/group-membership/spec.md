# Delta for Group Membership

## ADDED Requirements

### Requirement: Placeholder Membership Creation Is Distinct From Invitation

The system MUST provide a separate, owner-only mechanism (defined in full by the `placeholder-members` capability) to add a placeholder member directly. This mechanism MUST NOT reuse the `POST /groups/:id/members` invite-by-email/nickName path, MUST NOT create a PENDING membership awaiting acceptance, and MUST set the resulting `GroupMember` status to ACTIVE immediately — a credential-less member can never perform an accept action, so there is no PENDING state to wait in. Whether a placeholder membership counts toward `MAX_GROUP_MEMBERS` is determined by design; this requirement holds under either resolution.

#### Scenario: Owner adds a placeholder member and it is ACTIVE immediately

- GIVEN authenticated user is owner of group 1
- WHEN owner creates a placeholder member with display name "Carlos" (see `placeholder-members`)
- THEN the resulting `GroupMember` record has status ACTIVE immediately, with no PENDING intermediate state

#### Scenario: Placeholder creation does not require or consume an invite token

- GIVEN authenticated user is owner of group 1
- WHEN owner creates a placeholder member
- THEN no invite token is generated or consumed for this operation, distinguishing it from the existing invite flow

### Requirement: Claim Is a Third Outcome of the Membership Token Lifecycle

The membership lifecycle recognizes a third terminal outcome, alongside the existing invite-token outcomes of create-pending-membership and reactivate-removed-membership: claiming a placeholder via a single-use claim token, fully specified in `placeholder-members`. The claim outcome MUST NOT alter the existing create or reactivate outcomes for ordinary invite tokens.

#### Scenario: Claim outcome does not interfere with ordinary invites

- GIVEN group 1 has both an ordinary pending invite for `bob@example.com` and an unclaimed placeholder "Carlos"
- WHEN Carlos's claim token is consumed to set Carlos's credentials
- THEN Bob's pending invite remains unaffected and still awaits his accept/reject action

## Notes (dependencies on open design questions, not yet resolved)

- **`MAX_GROUP_MEMBERS` counting**: whether a placeholder counts toward the cap is left to `sdd-design`. The requirements above are written to hold regardless of that resolution.
- **Removing or renaming a placeholder with expense history**: the existing "Remove Member from Group" requirement's history-preservation rules were written for real members; this change does not modify that requirement. What happens when the owner removes or renames a placeholder that already carries expense history is an open design question and is deliberately NOT specified here to avoid prematurely committing to behavior.
