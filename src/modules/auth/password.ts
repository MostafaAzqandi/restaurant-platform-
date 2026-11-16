import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

/**
 * promisify() resolves to the 3-argument overload of scrypt and drops the
 * options parameter, so wrap the callback form explicitly to keep N/r/p.
 */
function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

/**
 * Password hashing with Node's built-in scrypt (decision 015: no native
 * dependency, memory-hard, part of node:crypto).
 *
 * Stored format — `scrypt$N$r$p$salt$hash`, salt and hash in base64 — keeps
 * the cost parameters next to the hash, so raising N later only affects new
 * hashes while old rows still verify.
 */
const N = 16384; // CPU/memory cost (OWASP floor for scrypt)
const R = 8; // block size
const P = 1; // parallelization
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const hash = await scryptAsync(password, salt, KEY_LENGTH, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64"), hash.toString("base64")].join("$");
}

/**
 * Constant-time verification. Returns false (never throws) for anything that
 * is not a well-formed scrypt hash we produced, so a corrupted row fails
 * closed instead of crashing login with a 500.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4] ?? "", "base64");
  const expected = Buffer.from(parts[5] ?? "", "base64");
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (n <= 0 || r <= 0 || p <= 0 || salt.length === 0 || expected.length === 0) return false;

  try {
    const actual = await scryptAsync(password, salt, expected.length, { N: n, r, p });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/**
 * Phone numbers are the login identifier (users.phone is unique), and people
 * type them in whichever digits their keyboard produces. Fold Persian (۰-۹)
 * and Arabic (٠-٩) digits to ASCII before lookup so `۰۹۱۲...` and
 * `0912...` match the same row. Trim surrounding whitespace too.
 */
export function normalizePhone(input: string): string {
  return input.trim().replace(/[۰-۹٠-٩]/g, (digit) => {
    const persian = PERSIAN_DIGITS.indexOf(digit);
    return String(persian >= 0 ? persian : ARABIC_DIGITS.indexOf(digit));
  });
}
