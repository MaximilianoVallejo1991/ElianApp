/**
 * Pure helpers for the placeholder-member / claim domain. Mirrors
 * `expensePermissions.js`'s header contract: if the backend rule these
 * transcribe changes, this file must change in the same commit.
 */

const NICKNAME_PATTERN = /^[a-zA-Z0-9_]+$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * A placeholder member has no credentialed `user.email` yet. Every backend
 * member projection includes `user` (e.g. `balance.service.js:96`); a row
 * with no `user` object at all is malformed and must never be offered an
 * owner action, so it resolves to `false` rather than throwing.
 */
export function isPlaceholderMember(member) {
  if (!member || !member.user) return false;
  return member.user.email == null;
}

/**
 * Client-side mirror of the backend's `consumeClaimSchema`
 * (apps/backend/src/schemas/auth.schemas.js:84-88).
 *
 * Discovered constraint: `addPlaceholderSchema` accepts any string of 1+
 * characters, so an owner can create a placeholder named "Mamá" or "Abuelo
 * Carlos" — names the claim form CANNOT accept, because `consumeClaimSchema`
 * requires 3-30 chars matching `/^[a-zA-Z0-9_]+$/` (same rule as
 * `registerSchema`). That asymmetry is accepted by design (see design.md,
 * "Discovered constraint" section) rather than loosened on the backend.
 * This function exists so that mismatch is caught here, with a specific
 * message, instead of round-tripping to the server as an opaque
 * `VALIDATION_ERROR` ("Validation failed").
 *
 * Returns `{ field, key }` for the first invalid field (nickName -> email ->
 * password, matching the claim form's field order), or `null` when valid.
 */
export function validateClaimForm({ nickName, email, password } = {}) {
  if (typeof nickName !== 'string' || nickName.length < 3 || nickName.length > 30) {
    return { field: 'nickName', key: 'claim.validation.nickNameLength' };
  }
  if (!NICKNAME_PATTERN.test(nickName)) {
    return { field: 'nickName', key: 'claim.validation.nickNameFormat' };
  }
  if (typeof email !== 'string' || !EMAIL_PATTERN.test(email)) {
    return { field: 'email', key: 'claim.validation.emailInvalid' };
  }
  if (typeof password !== 'string' || password.length < 6) {
    return { field: 'password', key: 'claim.validation.passwordLength' };
  }
  return null;
}
