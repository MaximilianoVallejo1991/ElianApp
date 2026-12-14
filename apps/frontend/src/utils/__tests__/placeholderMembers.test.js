import { describe, it, expect } from 'vitest';
import { isPlaceholderMember, validateClaimForm } from '../placeholderMembers.js';

describe('isPlaceholderMember', () => {
  it('returns true when the member has no email', () => {
    expect(isPlaceholderMember({ user: { email: null } })).toBe(true);
  });

  it('returns false when the member has a real email', () => {
    expect(isPlaceholderMember({ user: { email: 'carlos@example.com' } })).toBe(false);
  });

  it('returns false for a malformed row with no user object', () => {
    expect(isPlaceholderMember({})).toBe(false);
  });

  it('returns false for a null member', () => {
    expect(isPlaceholderMember(null)).toBe(false);
  });
});

describe('validateClaimForm', () => {
  const valid = { nickName: 'Carlos123', email: 'carlos@example.com', password: 'secret1' };

  it('accepts a valid form', () => {
    expect(validateClaimForm(valid)).toBeNull();
  });

  // Real-world case that triggered this module: an owner can create a
  // placeholder named "Mamá" (addPlaceholderSchema accepts any 1+ char
  // string), but the claim form must reject accented characters, same as
  // consumeClaimSchema's /^[a-zA-Z0-9_]+$/.
  it('rejects "Mamá" — accented characters are not allowed', () => {
    expect(validateClaimForm({ ...valid, nickName: 'Mamá' })).toEqual({
      field: 'nickName',
      key: 'claim.validation.nickNameFormat',
    });
  });

  it('rejects "Abuelo Carlos" — spaces are not allowed', () => {
    expect(validateClaimForm({ ...valid, nickName: 'Abuelo Carlos' })).toEqual({
      field: 'nickName',
      key: 'claim.validation.nickNameFormat',
    });
  });

  it('rejects a nickName shorter than 3 characters', () => {
    expect(validateClaimForm({ ...valid, nickName: 'ab' })).toEqual({
      field: 'nickName',
      key: 'claim.validation.nickNameLength',
    });
  });

  it('rejects a nickName longer than 30 characters', () => {
    expect(validateClaimForm({ ...valid, nickName: 'a'.repeat(31) })).toEqual({
      field: 'nickName',
      key: 'claim.validation.nickNameLength',
    });
  });

  it('rejects a malformed email', () => {
    expect(validateClaimForm({ ...valid, email: 'not-an-email' })).toEqual({
      field: 'email',
      key: 'claim.validation.emailInvalid',
    });
  });

  it('rejects a password shorter than 6 characters', () => {
    expect(validateClaimForm({ ...valid, password: '12345' })).toEqual({
      field: 'password',
      key: 'claim.validation.passwordLength',
    });
  });
});
