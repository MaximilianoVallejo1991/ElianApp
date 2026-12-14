# Delta for Group Management

## ADDED Requirements

### Requirement: Member Identity Never Renders Blank

The system MUST ensure every member-facing projection (group details, and any other view that lists members by `{ id, email, nickName }` or equivalent) includes a non-empty, human-readable display value for every member, including credential-less placeholders who have `email = NULL`. The system MUST NOT render a placeholder member's identity as blank, `null`, or an empty string in any such projection. The specific field or resolution strategy backing a placeholder's display name (e.g. whether it lives on `nickName`, a new field, or elsewhere) is determined by `placeholder-members` design; this requirement constrains only the externally observable outcome, not the storage mechanism, and holds under any resolution.

#### Scenario: Group details list a placeholder with a readable display name

- GIVEN group 1 has a placeholder member "Carlos" with `email = NULL`
- WHEN a member requests `GET /groups/1`
- THEN the `members` array entry for Carlos includes a non-empty display value, and `email` is absent or `null` without causing a blank or broken entry

#### Scenario: Placeholder's missing email does not break the projection shape

- GIVEN group 1 has a placeholder member with no email set
- WHEN a member requests `GET /groups/1`
- THEN the response still returns HTTP 200 with the same `{ id, name, currency, balanceMode, ownerId, members: [...] }` shape as for groups with only real members
