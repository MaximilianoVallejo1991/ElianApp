/**
 * Maps a backend error `code` to an i18n key, keyed by the UI `context`
 * that made the request. A flat `code -> key` map cannot work here: the
 * same code means different things in different places — `NICKNAME_EXISTS`
 * reads as "taken in this group" on create/rename, but as a claim-time
 * collision on the public claim page (see design.md ADR 2).
 */
const FALLBACK_KEY = 'common.errorUnknown';

const ERROR_KEYS = {
  memberLeave: {
    PENDING_COLLECTIVE_EXPENSE: 'member.errors.PENDING_COLLECTIVE_LEAVE',
  },
  memberRemove: {
    CANNOT_REMOVE_WITH_DEBTS: 'member.errors.CANNOT_REMOVE_WITH_DEBTS',
    PENDING_COLLECTIVE_EXPENSE: 'member.errors.PENDING_COLLECTIVE_REMOVE',
    FORBIDDEN: 'member.errors.FORBIDDEN',
  },
  placeholderCreate: {
    NICKNAME_EXISTS: 'member.errors.NICKNAME_EXISTS',
    GROUP_FULL: 'member.errors.GROUP_FULL',
    FORBIDDEN: 'member.errors.FORBIDDEN',
  },
  placeholderRename: {
    // Same key as create — Requirement 2 of the spec: identical within-group
    // collision copy regardless of create vs. rename.
    NICKNAME_EXISTS: 'member.errors.NICKNAME_EXISTS',
    FORBIDDEN: 'member.errors.FORBIDDEN',
  },
  claimLink: {
    NOT_A_PLACEHOLDER: 'member.errors.NOT_A_PLACEHOLDER',
    FORBIDDEN: 'member.errors.FORBIDDEN',
  },
  claim: {
    NICKNAME_EXISTS: 'claim.errors.NICKNAME_EXISTS',
    GROUP_FULL: 'claim.errors.GROUP_FULL',
    EMAIL_EXISTS: 'claim.errors.EMAIL_EXISTS',
    ALREADY_CLAIMED: 'claim.errors.ALREADY_CLAIMED',
    TOKEN_EXPIRED: 'claim.errors.TOKEN_EXPIRED',
    INVALID_TOKEN: 'claim.errors.INVALID_TOKEN',
  },
};

/**
 * Resolves a backend error `code` to an i18n key for the given UI `context`.
 *
 * `VALIDATION_ERROR` (validate.middleware.js's raw message is just
 * "Validation failed") and `UNKNOWN_ERROR` (set by the api response
 * interceptor) are intentionally absent from every context's table and
 * always fall back — neither code has user-readable copy to show.
 */
export function resolveErrorKey(code, context) {
  return ERROR_KEYS[context]?.[code] ?? FALLBACK_KEY;
}
