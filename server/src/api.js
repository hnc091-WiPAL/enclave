import express from "express";
import { db, q } from "./db.js";
import { newId } from "./crypto.js";
import { requireAuth, publicUser } from "./auth.js";

export const apiRouter = express.Router();
apiRouter.use(requireAuth("full"));

/* Users / directory -------------------------------------------------------- */

apiRouter.get("/users", (req, res) => {
  const query = String(req.query.query || "").trim().toLowerCase();
  const me = req.user.id;
  const rows = q.allUsers.all().filter(
    (u) =>
      u.id !== me &&
      (!query ||
        u.username.toLowerCase().includes(query) ||
        u.display_name.toLowerCase().includes(query))
  );
  res.json({ users: rows.slice(0, 25).map(publicUser) });
});

apiRouter.get("/users/:username", (req, res) => {
  const u = q.userByName.get(req.params.username);
  if (!u) return res.status(404).json({ error: "not_found" });
  res.json({ user: publicUser(u) });
});

/* Spaces (servers + channels + DMs) --------------------------------------- */

function channelView(c) {
  return {
    id: c.id,
    serverId: c.server_id,
    name: c.name,
    kind: c.kind,
    topic: c.topic,
    keyEpoch: c.key_epoch,
  };
}

apiRouter.get("/spaces", (req, res) => {
  const me = req.user.id;
  const servers = q.serversForUser.all(me).map((s) => ({
    id: s.id,
    name: s.name,
    icon: s.icon,
    inviteCode: s.invite_code,
    ownerId: s.owner_id,
    channels: q.channelsForServer.all(s.id).map(channelView),
  }));

  const dms = q.dmChannelsForUser.all(me).map((c) => {
    const peer = q
      .channelMembers.all(c.id)
      .find((m) => m.id !== me);
    return {
      id: c.id,
      kind: "dm",
      keyEpoch: c.key_epoch,
      peer: peer
        ? {
            id: peer.id,
            username: peer.username,
            displayName: peer.display_name,
            identityPublicKey: peer.identity_pub,
            signingPublicKey: peer.signing_pub,
            fingerprint: peer.fingerprint,
          }
        : null,
    };
  });

  res.json({ servers, dms });
});

apiRouter.post("/servers", (req, res) => {
  const name = String(req.body?.name || "").trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: "name_required" });
  const now = Date.now();
  const sid = newId("srv_");
  const invite = newId("").slice(0, 8).toLowerCase();
  q.insertServer.run(sid, name, req.body?.icon || "🔒", req.user.id, invite, now);
  q.addServerMember.run(sid, req.user.id, "owner", now);
  const chId = newId("chn_");
  q.insertChannel.run(chId, sid, "general", "text", "Community chat", now);
  q.addMember.run(chId, req.user.id, "owner", now);
  const server = q.serverById.get(sid);
  res.json({
    server: {
      id: server.id,
      name: server.name,
      icon: server.icon,
      inviteCode: server.invite_code,
      ownerId: server.owner_id,
      channels: q.channelsForServer.all(sid).map(channelView),
    },
  });
});

apiRouter.post("/servers/join", (req, res) => {
  const code = String(req.body?.inviteCode || "").trim().toLowerCase();
  const server = q.serverByInvite.get(code);
  if (!server) return res.status(404).json({ error: "invalid_invite" });
  const now = Date.now();
  q.addServerMember.run(server.id, req.user.id, "member", now);
  // Auto-join every text channel in the server.
  for (const c of q.channelsForServer.all(server.id)) {
    if (c.kind !== "voice") q.addMember.run(c.id, req.user.id, "member", now);
  }
  res.json({
    server: {
      id: server.id,
      name: server.name,
      icon: server.icon,
      inviteCode: server.invite_code,
      ownerId: server.owner_id,
      channels: q.channelsForServer.all(server.id).map(channelView),
    },
  });
});

apiRouter.post("/servers/:id/channels", (req, res) => {
  const server = q.serverById.get(req.params.id);
  if (!server) return res.status(404).json({ error: "not_found" });
  const isMember = db
    .prepare(`SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?`)
    .get(server.id, req.user.id);
  if (!isMember) return res.status(403).json({ error: "forbidden" });
  const name = String(req.body?.name || "").trim().slice(0, 40) || "channel";
  const kind = req.body?.kind === "voice" ? "voice" : "text";
  const now = Date.now();
  const chId = newId("chn_");
  q.insertChannel.run(chId, server.id, name, kind, req.body?.topic || null, now);
  // Add every current server member so keys can be wrapped to them.
  for (const m of q.serverMembers.all(server.id)) {
    q.addMember.run(chId, m.id, m.id === req.user.id ? "owner" : "member", now);
  }
  res.json({ channel: channelView(q.channelById.get(chId)) });
});

apiRouter.get("/servers/:id/members", (req, res) => {
  res.json({ members: q.serverMembers.all(req.params.id).map((m) => ({
    id: m.id, username: m.username, displayName: m.display_name,
    fingerprint: m.fingerprint, role: m.role,
  })) });
});

// Open (or reuse) a 1:1 DM channel with another user.
apiRouter.post("/dms", (req, res) => {
  const peer = q.userByName.get(String(req.body?.username || ""));
  if (!peer) return res.status(404).json({ error: "user_not_found" });
  if (peer.id === req.user.id) return res.status(400).json({ error: "cannot_dm_self" });

  // Find an existing 1:1 DM shared by exactly these two users.
  const mine = q.dmChannelsForUser.all(req.user.id);
  for (const c of mine) {
    const members = q.channelMembers.all(c.id);
    if (members.length === 2 && members.some((m) => m.id === peer.id)) {
      return res.json({ channel: dmView(c, peer, req.user.id) });
    }
  }
  const now = Date.now();
  const chId = newId("dm_");
  q.insertChannel.run(chId, null, `dm:${req.user.id}:${peer.id}`, "dm", null, now);
  q.addMember.run(chId, req.user.id, "member", now);
  q.addMember.run(chId, peer.id, "member", now);
  res.json({ channel: dmView(q.channelById.get(chId), peer, req.user.id) });
});

function dmView(c, peer, meId) {
  return {
    id: c.id,
    kind: "dm",
    keyEpoch: c.key_epoch,
    peer: {
      id: peer.id,
      username: peer.username,
      displayName: peer.display_name,
      identityPublicKey: peer.identity_pub,
      signingPublicKey: peer.signing_pub,
      fingerprint: peer.fingerprint,
    },
  };
}

/* Channel access + membership --------------------------------------------- */

function ensureMember(req, res) {
  const channel = q.channelById.get(req.params.id);
  if (!channel) {
    res.status(404).json({ error: "not_found" });
    return null;
  }
  let member = q.isMember.get(channel.id, req.user.id);
  // Auto-join server text channels for server members (Discord-style).
  if (!member && channel.server_id) {
    const inServer = db
      .prepare(`SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?`)
      .get(channel.server_id, req.user.id);
    if (inServer && channel.kind !== "voice") {
      q.addMember.run(channel.id, req.user.id, "member", Date.now());
      member = true;
    }
  }
  if (!member) {
    res.status(403).json({ error: "forbidden" });
    return null;
  }
  return channel;
}

apiRouter.get("/channels/:id/members", (req, res) => {
  const channel = ensureMember(req, res);
  if (!channel) return;
  res.json({
    members: q.channelMembers.all(channel.id).map((m) => ({
      id: m.id,
      username: m.username,
      displayName: m.display_name,
      identityPublicKey: m.identity_pub,
      signingPublicKey: m.signing_pub,
      fingerprint: m.fingerprint,
      role: m.role,
    })),
  });
});

/* Wrapped channel keys ----------------------------------------------------- */

// Fetch my wrapped key for a channel (latest epoch I have). null if none yet.
apiRouter.get("/channels/:id/key", (req, res) => {
  const channel = ensureMember(req, res);
  if (!channel) return;
  const row = q.latestChannelKey.get(channel.id, req.user.id);
  res.json({
    keyEpoch: channel.key_epoch,
    wrapped: row ? { epoch: row.epoch, wrappedKey: row.wrapped_key } : null,
    exists: !!q.anyChannelKey.get(channel.id, channel.key_epoch),
  });
});

// Upload wrapped keys for one or more members (channel creation or rotation).
// Body: { epoch, wraps: [{ userId, wrappedKey }] }
apiRouter.post("/channels/:id/key", (req, res) => {
  const channel = ensureMember(req, res);
  if (!channel) return;
  const epoch = Number(req.body?.epoch) || channel.key_epoch;
  const wraps = Array.isArray(req.body?.wraps) ? req.body.wraps : [];
  const now = Date.now();
  const tx = db.transaction(() => {
    for (const w of wraps) {
      if (!w?.userId || !w?.wrappedKey) continue;
      q.putChannelKey.run(channel.id, w.userId, epoch, w.wrappedKey, now);
    }
    if (epoch > channel.key_epoch) {
      // Rotation: advance the channel to the new epoch.
      db.prepare(`UPDATE channels SET key_epoch = ? WHERE id = ?`).run(epoch, channel.id);
    }
  });
  tx();
  res.json({ ok: true, epoch });
  // Nudge connected members to refetch their key.
  req.app.locals.gateway?.notifyKeyUpdate(channel.id, epoch);
});

/* Messages (ciphertext only) ---------------------------------------------- */

apiRouter.get("/channels/:id/messages", (req, res) => {
  const channel = ensureMember(req, res);
  if (!channel) return;
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const rows = q.messagesFor.all(channel.id, Date.now(), limit).reverse();
  res.json({ messages: rows.map(messageView) });
});

export function messageView(m) {
  return {
    id: m.id,
    channelId: m.channel_id,
    senderId: m.sender_id,
    keyEpoch: m.key_epoch,
    iv: m.iv,
    ciphertext: m.ciphertext,
    expiresAt: m.expires_at,
    createdAt: m.created_at,
  };
}

// Persist a ciphertext message. Shared by the REST fallback and the WS gateway.
export function persistMessage({ channelId, senderId, keyEpoch, iv, ciphertext, ttlMs }) {
  const now = Date.now();
  const row = {
    id: newId("msg_"),
    channel_id: channelId,
    sender_id: senderId,
    key_epoch: Number(keyEpoch) || 1,
    iv: String(iv),
    ciphertext: String(ciphertext),
    expires_at: ttlMs ? now + Number(ttlMs) : null,
    created_at: now,
  };
  q.insertMessage.run(row);
  return messageView(row);
}

apiRouter.post("/channels/:id/messages", (req, res) => {
  const channel = ensureMember(req, res);
  if (!channel) return;
  const { iv, ciphertext, keyEpoch, ttlMs } = req.body || {};
  if (!iv || !ciphertext) return res.status(400).json({ error: "missing_ciphertext" });
  const msg = persistMessage({
    channelId: channel.id,
    senderId: req.user.id,
    keyEpoch: keyEpoch || channel.key_epoch,
    iv,
    ciphertext,
    ttlMs,
  });
  res.json({ message: msg });
  req.app.locals.gateway?.broadcastMessage(channel.id, msg);
});
