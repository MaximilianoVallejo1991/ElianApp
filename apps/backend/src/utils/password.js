import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;

/**
 * Hash a plaintext password using bcrypt with cost factor 12.
 *
 * @param {string} plain — the plaintext password
 * @returns {Promise<string>} the hashed password
 */
export async function hashPassword(plain) {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

/**
 * Compare a plaintext password against a bcrypt hash.
 *
 * Guards against a credential-less row (`hashedPassword` is `null` on an
 * unclaimed placeholder-members placeholder, design.md ADR-8): bcrypt
 * throws on a non-string hash, so without this guard a placeholder row
 * would surface as a 500 instead of a normal auth failure.
 *
 * @param {string} plain — the plaintext password to check
 * @param {string | null | undefined} hash  — the stored bcrypt hash
 * @returns {Promise<boolean>} true if they match; false if hash is absent
 */
export async function comparePassword(plain, hash) {
  if (!hash) return false;
  return bcrypt.compare(plain, hash);
}
