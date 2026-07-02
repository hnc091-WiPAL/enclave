import { WebSocketServer } from "ws";
import { q, db } from "./db.js";
import { userFromToken } from "./auth.js";
import { persistMessage } from "./api.js";

/*
 * The gateway relays already-encrypted payloads between clients. It never has
 * plaintext or channel keys. Its jobs:
 *   • authenticate the socket with a session token
 *   • deliver ciphertext messages to the other members of a channel
 *   • broadcast presence + typing signals
 *   • bridge group-channel key exchange: a member lacking the current key can
 *     ask, and any member who holds it wraps it to the requester's public key
 */
export function attachGateway(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  // userId -> Set<ws>
  const sockets = new Map();

  const add = (userId, ws) => {
    if (!sockets.has(userId)) sockets.set(userId, new Set());
    sockets.get(userId).add(ws);
  };
  const remove = (userId, ws) => {
    const set = sockets.get(userId);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) sockets.delete(userId);
  };
  const isOnline = (userId) => sockets.has(userId);

  const sendTo = (userId, payload) => {
    const set = sockets.get(userId);
    if (!set) return;
    const data = JSON.stringify(payload);
    for (const ws of set) {
      if (ws.readyState === ws.OPEN) ws.send(data);
    }
  };

  const memberIds = (channelId) =>
    q.channelMembers.all(channelId).map((m) => m.id);

  const toChannel = (channelId, payload, exceptUserId = null) => {
    for (const id of memberIds(channelId)) {
      if (id === exceptUserId) continue;
      sendTo(id, payload);
    }
  };

  const broadcastPresence = (userId, status) => {
    // Tell everyone who shares a channel with this user.
    const peers = new Set();
    const rows = db
      .prepare(
        `SELECT DISTINCT m2.user_id AS uid
         FROM memberships m1 JOIN memberships m2 ON m1.channel_id = m2.channel_id
         WHERE m1.user_id = ?`
      )
      .all(userId);
    for (const r of rows) peers.add(r.uid);
    for (const uid of peers) sendTo(uid, { type: "presence", userId, status });
  };

  wss.on("connection", (ws) => {
    ws.userId = null;
    ws.isAlive = true;
    ws.on("pong", () => (ws.isAlive = true));

    ws.on("message", (buf) => {
      let msg;
      try {
        msg = JSON.parse(buf.toString());
      } catch {
        return;
      }

      // First message must authenticate the socket.
      if (!ws.userId) {
        if (msg.type !== "auth") {
          ws.send(JSON.stringify({ type: "error", error: "auth_required" }));
          return;
        }
        const user = userFromToken(msg.token, "full");
        if (!user) {
          ws.send(JSON.stringify({ type: "error", error: "auth_failed" }));
          ws.close();
          return;
        }
        ws.userId = user.id;
        add(user.id, ws);
        ws.send(JSON.stringify({ type: "ready", userId: user.id }));
        // Report who else is currently online among this user's peers.
        const online = [];
        const rows = db
          .prepare(
            `SELECT DISTINCT m2.user_id AS uid
             FROM memberships m1 JOIN memberships m2 ON m1.channel_id = m2.channel_id
             WHERE m1.user_id = ?`
          )
          .all(user.id);
        for (const r of rows) if (r.uid !== user.id && isOnline(r.uid)) online.push(r.uid);
        ws.send(JSON.stringify({ type: "presence_bulk", online }));
        broadcastPresence(user.id, "online");
        return;
      }

      switch (msg.type) {
        case "send": {
          const { channelId, iv, ciphertext, keyEpoch, ttlMs } = msg;
          if (!channelId || !iv || !ciphertext) return;
          if (!q.isMember.get(channelId, ws.userId)) return;
          const stored = persistMessage({
            channelId,
            senderId: ws.userId,
            keyEpoch,
            iv,
            ciphertext,
            ttlMs,
          });
          toChannel(channelId, { type: "message", message: stored });
          break;
        }

        case "typing": {
          if (!msg.channelId || !q.isMember.get(msg.channelId, ws.userId)) return;
          toChannel(
            msg.channelId,
            { type: "typing", channelId: msg.channelId, userId: ws.userId },
            ws.userId
          );
          break;
        }

        // A member lacks the current channel key and asks others to provide it.
        case "keyRequest": {
          const { channelId, epoch, identityPublicKey } = msg;
          if (!channelId || !q.isMember.get(channelId, ws.userId)) return;
          toChannel(
            channelId,
            {
              type: "keyRequest",
              channelId,
              epoch,
              fromUserId: ws.userId,
              identityPublicKey,
            },
            ws.userId
          );
          break;
        }

        // A member wraps the channel key to a requester and hands it back.
        case "keyProvide": {
          const { channelId, forUserId, epoch, wrappedKey } = msg;
          if (!channelId || !q.isMember.get(channelId, ws.userId)) return;
          if (!wrappedKey || !forUserId) return;
          q.putChannelKey.run(channelId, forUserId, Number(epoch) || 1, wrappedKey, Date.now());
          sendTo(forUserId, { type: "keyUpdate", channelId, epoch: Number(epoch) || 1 });
          break;
        }

        default:
          break;
      }
    });

    ws.on("close", () => {
      if (ws.userId) {
        remove(ws.userId, ws);
        if (!isOnline(ws.userId)) broadcastPresence(ws.userId, "offline");
      }
    });
  });

  // Heartbeat to drop dead sockets.
  const interval = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  wss.on("close", () => clearInterval(interval));

  // Surface a small API for the REST layer.
  return {
    broadcastMessage: (channelId, message) =>
      toChannel(channelId, { type: "message", message }),
    notifyKeyUpdate: (channelId, epoch) =>
      toChannel(channelId, { type: "keyUpdate", channelId, epoch }),
  };
}
