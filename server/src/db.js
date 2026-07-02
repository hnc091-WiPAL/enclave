import Database from "./sqlite.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { newId } from "./crypto.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, "..", "data");
fs.mkdirSync(dataDir, { recursive: true });

export const db = new Database(path.join(dataDir, "enclave.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id                TEXT PRIMARY KEY,
  username          TEXT UNIQUE NOT NULL,
  display_name      TEXT NOT NULL,
  kdf_salt          TEXT NOT NULL,          -- base64, client PBKDF2 salt
  kdf_iterations    INTEGER NOT NULL,
  auth_hash         TEXT NOT NULL,          -- scrypt(authSecret)
  identity_pub      TEXT NOT NULL,          -- base64 SPKI (ECDH P-256)
  signing_pub       TEXT NOT NULL,          -- base64 SPKI (ECDSA P-256)
  fingerprint       TEXT NOT NULL,          -- hex SHA-256 of identity_pub
  vault             TEXT NOT NULL,          -- base64, client-encrypted privkeys
  totp_secret       TEXT NOT NULL,          -- base32
  totp_active       INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope        TEXT NOT NULL DEFAULT 'full', -- 'setup' (pre-2FA) | 'mfa' | 'full'
  expires_at   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS servers (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  icon         TEXT,
  owner_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  invite_code  TEXT UNIQUE NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS channels (
  id           TEXT PRIMARY KEY,
  server_id    TEXT REFERENCES servers(id) ON DELETE CASCADE, -- NULL for DMs
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'text',  -- 'text' | 'voice' | 'dm'
  topic        TEXT,
  key_epoch    INTEGER NOT NULL DEFAULT 1,    -- bumped on channel-key rotation
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS memberships (
  channel_id   TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'member', -- 'owner' | 'admin' | 'member'
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (channel_id, user_id)
);

CREATE TABLE IF NOT EXISTS server_members (
  server_id    TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'member',
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (server_id, user_id)
);

-- Channel symmetric keys, each wrapped (encrypted) to one member's identity
-- public key on the client. The server stores only ciphertext + who it's for.
CREATE TABLE IF NOT EXISTS channel_keys (
  channel_id   TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  epoch        INTEGER NOT NULL,
  wrapped_key  TEXT NOT NULL,   -- base64 JSON {ephemeralPub, iv, ct}
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (channel_id, user_id, epoch)
);

CREATE TABLE IF NOT EXISTS messages (
  id            TEXT PRIMARY KEY,
  channel_id    TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  sender_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_epoch     INTEGER NOT NULL,
  iv            TEXT NOT NULL,   -- base64
  ciphertext    TEXT NOT NULL,   -- base64 (AES-256-GCM)
  expires_at    INTEGER,         -- for self-destructing messages
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
`);

/* Prepared statements ------------------------------------------------------ */

export const q = {
  insertUser: db.prepare(`
    INSERT INTO users (id, username, display_name, kdf_salt, kdf_iterations,
      auth_hash, identity_pub, signing_pub, fingerprint, vault, totp_secret,
      totp_active, created_at)
    VALUES (@id, @username, @display_name, @kdf_salt, @kdf_iterations,
      @auth_hash, @identity_pub, @signing_pub, @fingerprint, @vault,
      @totp_secret, 0, @created_at)`),
  userByName: db.prepare(`SELECT * FROM users WHERE username = ? COLLATE NOCASE`),
  userById: db.prepare(`SELECT * FROM users WHERE id = ?`),
  activateTotp: db.prepare(`UPDATE users SET totp_active = 1 WHERE id = ?`),
  allUsers: db.prepare(`SELECT id, username, display_name, identity_pub, signing_pub, fingerprint FROM users`),

  insertSession: db.prepare(`INSERT INTO sessions (token_hash, user_id, scope, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`),
  sessionByHash: db.prepare(`SELECT * FROM sessions WHERE token_hash = ?`),
  deleteSession: db.prepare(`DELETE FROM sessions WHERE token_hash = ?`),
  upgradeSession: db.prepare(`UPDATE sessions SET scope = ? WHERE token_hash = ?`),
  pruneSessions: db.prepare(`DELETE FROM sessions WHERE expires_at < ?`),

  insertServer: db.prepare(`INSERT INTO servers (id, name, icon, owner_id, invite_code, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
  serverById: db.prepare(`SELECT * FROM servers WHERE id = ?`),
  serverByInvite: db.prepare(`SELECT * FROM servers WHERE invite_code = ?`),
  addServerMember: db.prepare(`INSERT OR IGNORE INTO server_members (server_id, user_id, role, created_at) VALUES (?, ?, ?, ?)`),
  serversForUser: db.prepare(`
    SELECT s.* FROM servers s
    JOIN server_members m ON m.server_id = s.id
    WHERE m.user_id = ? ORDER BY s.created_at`),
  serverMembers: db.prepare(`
    SELECT u.id, u.username, u.display_name, u.fingerprint, sm.role
    FROM server_members sm JOIN users u ON u.id = sm.user_id
    WHERE sm.server_id = ?`),

  insertChannel: db.prepare(`INSERT INTO channels (id, server_id, name, kind, topic, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
  channelById: db.prepare(`SELECT * FROM channels WHERE id = ?`),
  channelsForServer: db.prepare(`SELECT * FROM channels WHERE server_id = ? ORDER BY created_at`),
  bumpEpoch: db.prepare(`UPDATE channels SET key_epoch = key_epoch + 1 WHERE id = ?`),

  addMember: db.prepare(`INSERT OR IGNORE INTO memberships (channel_id, user_id, role, created_at) VALUES (?, ?, ?, ?)`),
  isMember: db.prepare(`SELECT 1 FROM memberships WHERE channel_id = ? AND user_id = ?`),
  channelMembers: db.prepare(`
    SELECT u.id, u.username, u.display_name, u.identity_pub, u.signing_pub, u.fingerprint, mem.role
    FROM memberships mem JOIN users u ON u.id = mem.user_id
    WHERE mem.channel_id = ?`),
  dmChannelsForUser: db.prepare(`
    SELECT c.* FROM channels c
    JOIN memberships mem ON mem.channel_id = c.id
    WHERE c.kind = 'dm' AND mem.user_id = ? ORDER BY c.created_at`),

  putChannelKey: db.prepare(`INSERT OR REPLACE INTO channel_keys (channel_id, user_id, epoch, wrapped_key, created_at) VALUES (?, ?, ?, ?, ?)`),
  getChannelKey: db.prepare(`SELECT * FROM channel_keys WHERE channel_id = ? AND user_id = ? AND epoch = ?`),
  latestChannelKey: db.prepare(`SELECT * FROM channel_keys WHERE channel_id = ? AND user_id = ? ORDER BY epoch DESC LIMIT 1`),
  anyChannelKey: db.prepare(`SELECT 1 FROM channel_keys WHERE channel_id = ? AND epoch = ? LIMIT 1`),

  insertMessage: db.prepare(`INSERT INTO messages (id, channel_id, sender_id, key_epoch, iv, ciphertext, expires_at, created_at) VALUES (@id, @channel_id, @sender_id, @key_epoch, @iv, @ciphertext, @expires_at, @created_at)`),
  messagesFor: db.prepare(`
    SELECT * FROM messages
    WHERE channel_id = ? AND (expires_at IS NULL OR expires_at > ?)
    ORDER BY created_at DESC LIMIT ?`),
  deleteExpired: db.prepare(`DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?`),
};

/* Housekeeping ------------------------------------------------------------- */

export function sweep() {
  const now = Date.now();
  q.pruneSessions.run(now);
  q.deleteExpired.run(now);
}

/* Demo servers so a fresh account has somewhere to land. These have no owner
 * and no channel keys until a real user creates/join — messages in them are
 * still end-to-end encrypted under keys generated on the client. */
export function ensureDemoSpaces() {
  const exists = db.prepare(`SELECT 1 FROM servers WHERE invite_code = 'aegis'`).get();
  if (exists) return;
  const now = Date.now();
  const mk = (name, icon, invite, channels) => {
    const sid = newId("srv_");
    q.insertServer.run(sid, name, icon, null, invite, now);
    for (const c of channels) {
      q.insertChannel.run(newId("chn_"), sid, c.name, c.kind, c.topic ?? null, now);
    }
    return sid;
  };
  mk("Aegis Collective", "🛡️", "aegis", [
    { name: "welcome", kind: "text", topic: "Read me first" },
    { name: "general", kind: "text", topic: "Community chat" },
    { name: "cryptography", kind: "text", topic: "Ciphers, protocols, proofs" },
    { name: "War Room", kind: "voice" },
  ]);
  mk("Redwood Team", "🌲", "redwood", [
    { name: "standup", kind: "text", topic: "Daily sync" },
    { name: "incidents", kind: "text", topic: "Security incidents" },
  ]);
  console.log("✔ Seeded demo servers (invite codes: aegis, redwood)");
}
