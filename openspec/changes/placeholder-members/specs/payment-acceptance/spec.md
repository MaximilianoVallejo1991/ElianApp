# Delta for Payment Acceptance

## MODIFIED Requirements

### Requirement: Accept Payment

The system MUST allow the payment receiver (`toUserId`) to accept a PENDING payment, in both DYNAMIC and STATIC groups, independent of any closure or period state. The system SHALL transition the payment `status` from PENDING to ACCEPTED via an atomic conditional update that re-asserts `status = 'PENDING'` inside the write (`updateMany` + count), never via a separate read-then-write. Only the authenticated user matching `toUserId` MAY accept — EXCEPT that the group owner MAY accept a PENDING payment on behalf of ANY member of the group, always, regardless of whether that member is a credential-less placeholder or holds real login credentials. This owner bypass grants the owner unilateral power to mark a payment as received on behalf of a member who has a real account and might disagree with that outcome; this consequence is accepted deliberately and MUST NOT be narrowed to placeholders only. The system MUST return HTTP 200 with the updated payment, including `fromUser` and `toUser` relations. If the payment is no longer PENDING at write time (already accepted, rejected, or lost a concurrent race), the system MUST return HTTP 409 `NOT_PENDING` instead of a success response.

(Previously: only the authenticated user matching `toUserId` could accept; no owner bypass existed for any member)

#### Scenario: Creditor accepts payment in a STATIC group during closure

- GIVEN STATIC group with CLOSING period, payment 1 with `toUserId=user2`, `status=PENDING`
- WHEN user 2 submits `POST /payments/1/accept`
- THEN payment status transitions to ACCEPTED, system returns HTTP 200

#### Scenario: Creditor accepts payment in a DYNAMIC group with no closure involved

- GIVEN DYNAMIC group with payment 1 recorded by user 1, `toUserId=user2`, `status=PENDING`, no closure or period in progress
- WHEN user 2 submits `POST /payments/1/accept`
- THEN payment status transitions to ACCEPTED, system returns HTTP 200, and the payment now counts toward balances

#### Scenario: Non-receiver, non-owner cannot accept

- GIVEN a group with payment 1 where `toUserId=user2`, and user 3 is neither the receiver nor the group owner
- WHEN user 3 submits `POST /payments/1/accept`
- THEN system returns HTTP 403 with `{ error: "Only the payment receiver can accept", code: "FORBIDDEN" }`

#### Scenario: Owner accepts on behalf of a member who holds real credentials

- GIVEN group 1's owner is user 1, payment 1 with `toUserId=user2` (user 2 has a real registered account with email/password), `status=PENDING`
- WHEN owner (user 1) submits `POST /payments/1/accept`
- THEN payment status transitions to ACCEPTED and system returns HTTP 200, even though user 1 is neither `toUserId` nor a placeholder's claimer

#### Scenario: Owner accepts on behalf of a credential-less placeholder

- GIVEN group 1's owner is user 1, payment 1 with `toUserId` set to an unclaimed placeholder member, `status=PENDING`
- WHEN owner (user 1) submits `POST /payments/1/accept`
- THEN payment status transitions to ACCEPTED and system returns HTTP 200

#### Scenario: Concurrent accept requests yield exactly one winner

- GIVEN payment 1 with `toUserId=user2`, `status=PENDING`
- WHEN two concurrent `POST /payments/1/accept` requests arrive from user 2
- THEN exactly one request transitions the payment to ACCEPTED and returns HTTP 200 with `fromUser`/`toUser` populated
- AND the other request receives HTTP 409 with `code: "NOT_PENDING"`, never a success response

### Requirement: Reject Payment

The system MUST allow the payment receiver (`toUserId`) to reject a PENDING payment, in both DYNAMIC and STATIC groups, independent of any closure or period state. The system SHALL transition the payment `status` from PENDING to REJECTED via an atomic conditional update that re-asserts `status = 'PENDING'` inside the write (`updateMany` + count), never via a separate read-then-write. Only the authenticated user matching `toUserId` MAY reject — EXCEPT that the group owner MAY reject a PENDING payment on behalf of ANY member of the group, always, under the same bypass and the same accepted consequence described in the Accept Payment requirement. The system MUST return HTTP 200 with the updated payment, including `fromUser`/`toUser` relations and an optional `rejectionReason`. If the payment is no longer PENDING at write time, the system MUST return HTTP 409 `NOT_PENDING` instead of a success response.

(Previously: only the authenticated user matching `toUserId` could reject; no owner bypass existed for any member)

#### Scenario: Creditor rejects payment in a DYNAMIC group

- GIVEN DYNAMIC group with payment 1, `toUserId=user2`, `status=PENDING`
- WHEN user 2 submits `POST /payments/1/reject` with `{ rejectionReason: "Incorrect amount" }`
- THEN payment status transitions to REJECTED, system returns HTTP 200

#### Scenario: Non-receiver, non-owner cannot reject

- GIVEN a group with payment 1 where `toUserId=user2`, and user 3 is neither the receiver nor the group owner
- WHEN user 3 submits `POST /payments/1/reject`
- THEN system returns HTTP 403 with `{ error: "Only the payment receiver can reject", code: "FORBIDDEN" }`

#### Scenario: Owner rejects on behalf of a member who holds real credentials

- GIVEN group 1's owner is user 1, payment 1 with `toUserId=user2` (user 2 has a real registered account), `status=PENDING`
- WHEN owner (user 1) submits `POST /payments/1/reject` with `{ rejectionReason: "Not received" }`
- THEN payment status transitions to REJECTED and system returns HTTP 200, even though user 2 might disagree with that outcome

#### Scenario: Concurrent accept and reject on the same payment yield one terminal status

- GIVEN payment 1 with `toUserId=user2`, `status=PENDING`
- WHEN a concurrent `accept` and `reject` request from user 2 both target payment 1
- THEN exactly one request succeeds and the payment reaches exactly one terminal status (`ACCEPTED` or `REJECTED`)
- AND the losing request receives HTTP 409 `NOT_PENDING`, and its response never claims a different outcome than the final DB state
