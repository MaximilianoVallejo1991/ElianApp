# Delta for User Authentication

## MODIFIED Requirements

### Requirement: User Login

The system MUST validate email and password credentials. The system SHALL issue a JWT cookie on successful login. The JWT MUST be stored in an httpOnly, secure cookie. The cookie MUST contain `{ userId, email }` as payload. The system MUST return HTTP 401 for invalid credentials. The system MUST reject every login attempt where the submitted email is `NULL`, empty, or does not resolve to a `User` row that has BOTH a non-NULL `email` AND a password hash set — credential-less (placeholder) `User` rows MUST NEVER authenticate, regardless of what password value is submitted.

(Previously: validated email/password without an explicit guard against credential-less rows; login resolves by email so a `NULL` email already matched nothing, but this was an implicit side effect, not an enforced, tested guarantee)

#### Scenario: Successful login

- GIVEN user with email `alice@example.com` and password `Secret123` exists
- WHEN user submits `POST /auth/login` with `{ email: "alice@example.com", password: "Secret123" }`
- THEN system sets httpOnly JWT cookie and returns HTTP 200 with `{ id, email, nickName }`

#### Scenario: Invalid password

- GIVEN user with email `alice@example.com` exists with password `Secret123`
- WHEN user submits `POST /auth/login` with `{ email: "alice@example.com", password: "WrongPass" }`
- THEN system returns HTTP 401 with `{ error: "Invalid credentials", code: "INVALID_CREDENTIALS" }`

#### Scenario: Non-existent user

- GIVEN no user with email `alice@example.com` exists
- WHEN user submits `POST /auth/login` with `{ email: "alice@example.com", password: "Secret123" }`
- THEN system returns HTTP 401 with `{ error: "Invalid credentials", code: "INVALID_CREDENTIALS" }`

#### Scenario: Credential-less placeholder can never log in

- GIVEN a placeholder `User` row exists with `email = NULL` and no password hash, as a member of some group
- WHEN a request submits `POST /auth/login` with any email/password guess, including an empty string or `null` for email
- THEN system returns HTTP 401 with `{ error: "Invalid credentials", code: "INVALID_CREDENTIALS" }`, and no placeholder row ever authenticates regardless of the password value tried

#### Scenario: Login with NULL or empty email is rejected

- GIVEN any state of the `User` table
- WHEN a request submits `POST /auth/login` with `{ email: null, password: "anything" }` or `{ email: "", password: "anything" }`
- THEN system returns HTTP 401 with `{ error: "Invalid credentials", code: "INVALID_CREDENTIALS" }` without matching any row

### Requirement: User Registration

The system MUST accept `email`, `nickName`, and `password` for new user registration. The system SHALL hash the password using bcrypt with cost factor 12 before storage. The system MUST reject registration when email already exists with HTTP 400. The system MUST reject registration when nickName already exists with HTTP 400. The presence of credential-less placeholder rows (`email = NULL`) MUST NOT affect the email-uniqueness check — the `EMAIL_EXISTS` rejection MUST trigger only when the submitted email matches an existing NON-NULL email.

(Previously: uniqueness check was not explicitly specified against the case of multiple `NULL`-email rows coexisting in the table)

#### Scenario: Successful registration

- GIVEN no user with email `alice@example.com` exists
- WHEN user submits `POST /auth/register` with `{ email: "alice@example.com", nickName: "alice", password: "Secret123" }`
- THEN system creates user with hashed password and returns HTTP 201 with `{ id, email, nickName }`

#### Scenario: Email already exists

- GIVEN user with email `alice@example.com` exists
- WHEN user submits `POST /auth/register` with `{ email: "alice@example.com", nickName: "bob", password: "Secret123" }`
- THEN system returns HTTP 400 with `{ error: "Email already registered", code: "EMAIL_EXISTS" }`

#### Scenario: nickName already exists

- GIVEN user with nickName `alice` exists
- WHEN user submits `POST /auth/register` with `{ email: "other@example.com", nickName: "alice", password: "Secret123" }`
- THEN system returns HTTP 400 with `{ error: "Nickname already taken", code: "NICKNAME_EXISTS" }`

#### Scenario: Registration unaffected by existing placeholder rows

- GIVEN one or more placeholder `User` rows with `email = NULL` already exist in the table
- WHEN user submits `POST /auth/register` with a genuinely new, non-NULL email
- THEN system creates the user normally and returns HTTP 201; the existing `NULL`-email rows never trigger `EMAIL_EXISTS`
