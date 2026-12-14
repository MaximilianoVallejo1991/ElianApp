import { describe, it, expect } from 'vitest';
import { resolveErrorKey } from '../errorKeys.js';
import en from '../../locales/en.json';
import es from '../../locales/es.json';

function hasKey(locale, dottedKey) {
  return (
    dottedKey
      .split('.')
      .reduce((obj, part) => (obj == null ? obj : obj[part]), locale) !== undefined
  );
}

// Mirrors the context -> code table in errorKeys.js (design.md ADR 2).
// Kept explicit here (not imported) so the test independently proves the
// matrix, rather than trusting the implementation's own shape.
const CONTEXT_CODES = {
  placeholderCreate: ['NICKNAME_EXISTS', 'GROUP_FULL', 'FORBIDDEN'],
  placeholderRename: ['NICKNAME_EXISTS', 'FORBIDDEN'],
  claimLink: ['NOT_A_PLACEHOLDER', 'FORBIDDEN'],
  claim: [
    'NICKNAME_EXISTS',
    'GROUP_FULL',
    'EMAIL_EXISTS',
    'ALREADY_CLAIMED',
    'TOKEN_EXPIRED',
    'INVALID_TOKEN',
  ],
};

describe('resolveErrorKey', () => {
  for (const [context, codes] of Object.entries(CONTEXT_CODES)) {
    for (const code of codes) {
      it(`resolves ${context}/${code} to a key present in both en and es`, () => {
        const key = resolveErrorKey(code, context);
        expect(key).toBeTruthy();
        expect(hasKey(en, key)).toBe(true);
        expect(hasKey(es, key)).toBe(true);
      });
    }
  }

  it('resolves NICKNAME_EXISTS to a different key for placeholderCreate than for claim', () => {
    expect(resolveErrorKey('NICKNAME_EXISTS', 'placeholderCreate')).not.toBe(
      resolveErrorKey('NICKNAME_EXISTS', 'claim')
    );
  });

  it('resolves NICKNAME_EXISTS to the SAME key for placeholderCreate and placeholderRename', () => {
    expect(resolveErrorKey('NICKNAME_EXISTS', 'placeholderCreate')).toBe(
      resolveErrorKey('NICKNAME_EXISTS', 'placeholderRename')
    );
  });

  it('resolves GROUP_FULL to a different key for placeholderCreate than for claim', () => {
    expect(resolveErrorKey('GROUP_FULL', 'placeholderCreate')).not.toBe(
      resolveErrorKey('GROUP_FULL', 'claim')
    );
  });

  it('falls back for an unknown code', () => {
    expect(resolveErrorKey('SOME_UNKNOWN_CODE', 'claim')).toBe('common.errorUnknown');
  });

  it('falls back for an unknown context', () => {
    expect(resolveErrorKey('NICKNAME_EXISTS', 'somethingElse')).toBe('common.errorUnknown');
  });

  // VALIDATION_ERROR carries no user-readable copy (validate.middleware.js
  // raw message is just "Validation failed") and must always fall back.
  it('falls back for VALIDATION_ERROR in every known context', () => {
    for (const context of Object.keys(CONTEXT_CODES)) {
      expect(resolveErrorKey('VALIDATION_ERROR', context)).toBe('common.errorUnknown');
    }
  });

  it('falls back for UNKNOWN_ERROR (set by the api interceptor)', () => {
    expect(resolveErrorKey('UNKNOWN_ERROR', 'claim')).toBe('common.errorUnknown');
  });

  it('falls back for undefined or null code', () => {
    expect(resolveErrorKey(undefined, 'claim')).toBe('common.errorUnknown');
    expect(resolveErrorKey(null, 'claim')).toBe('common.errorUnknown');
  });

  it('falls back for undefined or null context', () => {
    expect(resolveErrorKey('NICKNAME_EXISTS', undefined)).toBe('common.errorUnknown');
    expect(resolveErrorKey('NICKNAME_EXISTS', null)).toBe('common.errorUnknown');
  });
});

// PR3: validateClaimForm (placeholderMembers.js) returns these keys directly,
// bypassing resolveErrorKey. They were left out of the locale files in PR1
// pending PR3's claim.* namespace (spec Requirement 7 — no dangling key).
describe('claim.validation.* locale completeness', () => {
  const VALIDATION_KEYS = [
    'claim.validation.nickNameLength',
    'claim.validation.nickNameFormat',
    'claim.validation.emailInvalid',
    'claim.validation.passwordLength',
  ];

  for (const key of VALIDATION_KEYS) {
    it(`${key} exists in both en and es`, () => {
      expect(hasKey(en, key)).toBe(true);
      expect(hasKey(es, key)).toBe(true);
    });
  }
});
