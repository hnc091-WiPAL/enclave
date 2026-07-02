import crypto from "node:crypto";
import { config } from "./config.js";

/* ---------------------------------------------------------------------------
 * Identifiers & encoding
 * ------------------------------------------------------------------------- */

export const newId = (prefix = "") =>
  prefix + crypto.randomBytes(12).toString("base64url");

export const randomToken = () => crypto.randomBytes(32).toString("base64url");

const b64 = (buf) => Buffer.from(buf).toString("base64");
const fromB64 = (str) => Buffer.from(str, "base64");

/* ---------------------------------------------------------------------------
 * Authentication secret hashing (scrypt)
 *
 * The client derives `authSecret` from the user's password (PBKDF2) and sends
 * only that. We never see the raw password. We still store `authSecret` behind
 * a slow hash so a database leak does not immediately yield the value.
 * ------------------------------------------------------------------------- */

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 32 };

export function hashSecret(authSecretB64) {
  const salt = crypto.randomBytes(16);
  const secret = fromB64(authSecretB64);
  const dk = crypto.scryptSync(secret, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 128 * SCRYPT.N * SCRYPT.r * 2,
  });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${b64(salt)}$${b64(dk)}`;
}

export function verifySecret(authSecretB64, stored) {
  try {
    const [scheme, N, r, p, saltB64, dkB64] = stored.split("$");
    if (scheme !== "scrypt") return false;
    const salt = fromB64(saltB64);
    const expected = fromB64(dkB64);
    const dk = crypto.scryptSync(fromB64(authSecretB64), salt, expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 128 * Number(N) * Number(r) * 2,
    });
    return dk.length === expected.length && crypto.timingSafeEqual(dk, expected);
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------------------
 * Prelogin salt
 *
 * The client needs a stable KDF salt to derive its master key *before* it can
 * authenticate. We derive it deterministically from the username and the server
 * secret so it is stable, does not require a round-trip to store, and does not
 * reveal whether an account exists (unknown users get a plausible salt too).
 * ------------------------------------------------------------------------- */

export function preloginSalt(username) {
  return crypto
    .createHmac("sha256", config.secret)
    .update("prelogin:" + username.toLowerCase())
    .digest()
    .subarray(0, 16)
    .toString("base64");
}

/* ---------------------------------------------------------------------------
 * Opaque session tokens
 *
 * Format: <random>.<hmac>. The random half is stored (hashed) in the sessions
 * table so tokens are revocable; the HMAC lets us reject forgeries cheaply
 * before touching the database.
 * ------------------------------------------------------------------------- */

export function signToken(raw) {
  const mac = crypto
    .createHmac("sha256", config.secret)
    .update(raw)
    .digest("base64url");
  return `${raw}.${mac}`;
}

export function parseToken(token) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const idx = token.lastIndexOf(".");
  const raw = token.slice(0, idx);
  const mac = token.slice(idx + 1);
  const expected = crypto
    .createHmac("sha256", config.secret)
    .update(raw)
    .digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return raw;
}

export const hashTokenForStore = (raw) =>
  crypto.createHash("sha256").update(raw).digest("hex");

/* ---------------------------------------------------------------------------
 * TOTP — RFC 6238 (HMAC-SHA1, 30s step, 6 digits). Verified against the test
 * vectors in the accompanying crypto tests.
 * ------------------------------------------------------------------------- */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecret(bytes = 20) {
  const raw = crypto.randomBytes(bytes);
  let bits = "";
  for (const byte of raw) bits += byte.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i + 5 <= bits.length; i += 5)
    out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}

function base32Decode(secret) {
  const clean = secret.replace(/=+$/,"").toUpperCase().replace(/\s/g, "");
  let bits = "";
  for (const ch of clean) {
    const val = B32.indexOf(ch);
    if (val === -1) continue;
    bits += val.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function totpAt(secret, counter, digits = 6) {
  const key = base32Decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (bin % 10 ** digits).toString().padStart(digits, "0");
}

export function verifyTotp(secret, code, window = 1, step = 30) {
  if (!code) return false;
  const trimmed = String(code).trim();
  const counter = Math.floor(Date.now() / 1000 / step);
  for (let w = -window; w <= window; w++) {
    if (totpAt(secret, counter + w) === trimmed) return true;
  }
  return false;
}

export function otpauthUri(secret, account, issuer = "Enclave") {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
