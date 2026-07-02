import crypto from "node:crypto";

const {
  PORT,
  ENCLAVE_SECRET,
  CLIENT_ORIGIN,
  SESSION_TTL_HOURS,
} = process.env;

if (!ENCLAVE_SECRET) {
  console.warn(
    "\n⚠  ENCLAVE_SECRET is not set — using an ephemeral dev secret.\n" +
      "   Sessions will be invalidated on restart. Set ENCLAVE_SECRET in production.\n"
  );
}

export const config = {
  port: Number(PORT) || 8787,
  // Server-side secret. Used to HMAC session tokens and to derive a stable,
  // non-enumerable prelogin salt per username. Ephemeral if unset.
  secret: ENCLAVE_SECRET || crypto.randomBytes(48).toString("base64url"),
  origins: (CLIENT_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  sessionTtlMs: (Number(SESSION_TTL_HOURS) || 168) * 60 * 60 * 1000,
  // Client-side key-derivation parameters handed out at prelogin. The client
  // derives its master key with these; the server never sees the password.
  kdf: {
    name: "PBKDF2-SHA256",
    iterations: 210000,
  },
};
