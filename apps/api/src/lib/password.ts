import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: string,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

/**
 * Password hashing with scrypt from Node's stdlib.
 *
 * Why scrypt and not argon2/bcrypt: both are native addons that need a
 * toolchain at install time, which breaks slim Docker images and Windows dev
 * machines for no security gain at these parameters. scrypt is memory-hard,
 * FIPS-adjacent and already in the runtime.
 *
 * Format: `scrypt$N$r$p$salt$hash` — self-describing, so parameters can be
 * raised later and old hashes still verify.
 */

const PARAMS = { N: 16_384, r: 8, p: 1 } as const;
const KEY_LENGTH = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = await scrypt(password, salt, KEY_LENGTH, PARAMS);
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) {
    // Still burn comparable time so "no such user" and "wrong password" are
    // indistinguishable from the outside.
    await scrypt(password, 'decoy-salt', KEY_LENGTH, PARAMS);
    return false;
  }

  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [, nRaw, rRaw, pRaw, salt, expectedHex] = parts;
  const N = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!salt || !expectedHex || !Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) {
    return false;
  }

  let derived: Buffer;
  try {
    derived = await scrypt(password, salt, expectedHex.length / 2, { N, r, p });
  } catch {
    return false;
  }

  const expected = Buffer.from(expectedHex, 'hex');
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}
