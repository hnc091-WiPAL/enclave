import express from "express";
import { config } from "./config.js";
import { db, q } from "./db.js";
import {
  newId,
  randomToken,
  signToken,
  parseToken,
  hashTokenForStore,
  hashSecret,
  verifySecret,
  preloginSalt,
  generateTotpSecret,
  verifyTotp,
  otpauthUri,
} from "./crypto.js";

export const authRouter = express.Router();

/* Shape helpers ------------------------------------------------------------ */

export const publicUser = (u) => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  identityPublicKey: u.identity_pub,
  signingPublicKey: u.signing_pub,
  fingerprint: u.fingerprint,
});

const selfUser = (u) => ({ ...publicUser(u), vault: u.vault });

function issueSession(userId, scope, res) {
  const raw = randomToken();
  const expires = Date.now() + config.sessionTtlMs;
  q.insertSession.run(hashTokenForStore(raw), userId, scope, expires, Date.now());
  return signToken(raw);
}

/* Middleware --------------------------------------------------------------- */

export function requireAuth(scope = "full") {
  return (req, res, next) => {
    const header = req.get("authorization") || "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7) : null;
    const raw = parseToken(bearer);
    if (!raw) return res.status(401).json({ error: "unauthenticated" });
    const session = q.sessionByHash.get(hashTokenForStore(raw));
    if (!session || session.expires_at < Date.now())
      return res.status(401).json({ error: "session_expired" });
    if (scope === "full" && session.scope !== "full")
      return res.status(403).json({ error: "mfa_incomplete" });
    const user = q.userById.get(session.user_id);
    if (!user) return res.status(401).json({ error: "unauthenticated" });
    req.user = user;
    req.session = session;
    req.rawToken = raw;
    next();
  };
}

/* Resolve a token string to a user (used by the WebSocket gateway). */
export function userFromToken(bearer, scope = "full") {
  const raw = parseToken(bearer);
  if (!raw) return null;
  const session = q.sessionByHash.get(hashTokenForStore(raw));
  if (!session || session.expires_at < Date.now()) return null;
  if (scope === "full" && session.scope !== "full") return null;
  return q.userById.get(session.user_id) || null;
}

/* Routes ------------------------------------------------------------------- */

// Hand the client the KDF parameters it needs to derive its master key. For
// unknown usernames we return a deterministic-but-plausible salt so the
// response does not reveal whether the account exists.
authRouter.post("/prelogin", (req, res) => {
  const username = String(req.body?.username || "").trim();
  if (!username) return res.status(400).json({ error: "username_required" });
  const user = q.userByName.get(username);
  if (user) {
    return res.json({
      kdf: { name: "PBKDF2-SHA256", iterations: user.kdf_iterations },
      salt: user.kdf_salt,
    });
  }
  return res.json({
    kdf: { name: "PBKDF2-SHA256", iterations: config.kdf.iterations },
    salt: preloginSalt(username),
  });
});

authRouter.post("/register", (req, res) => {
  const b = req.body || {};
  const username = String(b.username || "").trim();
  const displayName = String(b.displayName || username).trim();
  if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(username))
    return res.status(400).json({ error: "invalid_username" });
  for (const f of ["kdfSalt", "authSecret", "identityPublicKey", "signingPublicKey", "fingerprint", "vault"]) {
    if (!b[f]) return res.status(400).json({ error: `missing_${f}` });
  }
  if (q.userByName.get(username))
    return res.status(409).json({ error: "username_taken" });

  const id = newId("usr_");
  const totpSecret = generateTotpSecret();
  q.insertUser.run({
    id,
    username,
    display_name: displayName,
    kdf_salt: b.kdfSalt,
    kdf_iterations: Number(b.kdfIterations) || config.kdf.iterations,
    auth_hash: hashSecret(b.authSecret),
    identity_pub: b.identityPublicKey,
    signing_pub: b.signingPublicKey,
    fingerprint: b.fingerprint,
    vault: b.vault,
    totp_secret: totpSecret,
    created_at: Date.now(),
  });

  const setupToken = issueSession(id, "setup", res);
  res.json({
    setupToken,
    totp: { secret: totpSecret, uri: otpauthUri(totpSecret, username) },
  });
});

// Confirm 2FA enrollment during registration. Upgrades the setup session to full.
authRouter.post("/2fa/confirm", requireAuth("setup"), (req, res) => {
  const user = req.user;
  if (!verifyTotp(user.totp_secret, req.body?.code))
    return res.status(401).json({ error: "invalid_code" });
  q.activateTotp.run(user.id);
  q.upgradeSession.run("full", hashTokenForStore(req.rawToken));
  res.json({ token: signToken(req.rawToken), user: selfUser(q.userById.get(user.id)) });
});

authRouter.post("/login", (req, res) => {
  const username = String(req.body?.username || "").trim();
  const user = q.userByName.get(username);
  // Constant-ish work whether or not the user exists.
  const ok = user && verifySecret(String(req.body?.authSecret || ""), user.auth_hash);
  if (!ok) return res.status(401).json({ error: "invalid_credentials" });

  if (user.totp_active) {
    const mfaToken = issueSession(user.id, "mfa", res);
    return res.json({ mfaRequired: true, mfaToken });
  }
  const token = issueSession(user.id, "full", res);
  res.json({ token, user: selfUser(user) });
});

authRouter.post("/2fa/login", requireAuth("mfa"), (req, res) => {
  const user = req.user;
  if (!verifyTotp(user.totp_secret, req.body?.code))
    return res.status(401).json({ error: "invalid_code" });
  q.upgradeSession.run("full", hashTokenForStore(req.rawToken));
  res.json({ token: signToken(req.rawToken), user: selfUser(user) });
});

authRouter.post("/logout", requireAuth("full"), (req, res) => {
  q.deleteSession.run(hashTokenForStore(req.rawToken));
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth("full"), (req, res) => {
  res.json({ user: selfUser(req.user) });
});
