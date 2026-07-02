import { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";
import { api, session, connectSocket } from "./api.js";
import * as E from "./crypto.js";

const StoreContext = createContext(null);
export const useStore = () => useContext(StoreContext);

export function StoreProvider({ children }) {
  // loading | auth | locked | ready
  const [phase, setPhase] = useState("loading");
  const [me, setMe] = useState(null);
  const [spaces, setSpaces] = useState({ servers: [], dms: [] });
  const [activeId, setActiveId] = useState(null);
  const [channelMeta, setChannelMeta] = useState(null); // { channel, members }
  const [messages, setMessages] = useState([]);
  const [presence, setPresence] = useState(() => new Set());
  const [typing, setTyping] = useState({}); // channelId -> { userId: ts }
  const [unread, setUnread] = useState({}); // channelId -> count
  const [socketUp, setSocketUp] = useState(false);
  const [banner, setBanner] = useState(null);
  const [pendingReg, setPendingReg] = useState(null); // during 2FA enrollment
  const [pendingMfa, setPendingMfa] = useState(null); // during login 2FA

  const keyring = useRef(null); // { identityPrivate, signingPrivate }
  const chanKeys = useRef(new Map()); // `${cid}:${epoch}` -> { key, raw }
  const dmKeys = useRef(new Map()); // cid -> AES key
  const membersCache = useRef(new Map()); // cid -> members[]
  const socket = useRef(null);
  const activeRef = useRef(null);
  const keyWaiters = useRef(new Map()); // cid -> resolve()
  const meRef = useRef(null);

  const flash = (kind, text, ms = 4000) => {
    setBanner({ kind, text });
    if (ms) setTimeout(() => setBanner((b) => (b?.text === text ? null : b)), ms);
  };

  /* ---- key helpers ------------------------------------------------------ */

  const signerKeyFor = useCallback((channel, senderId) => {
    if (senderId === meRef.current?.id) return meRef.current?.signingPublicKey;
    if (channel.kind === "dm") return channel.peer?.signingPublicKey;
    const m = (membersCache.current.get(channel.id) || []).find((x) => x.id === senderId);
    return m?.signingPublicKey;
  }, []);

  const dmKeyFor = useCallback(async (channel) => {
    if (dmKeys.current.has(channel.id)) return dmKeys.current.get(channel.id);
    const key = await E.deriveDmKey(
      keyring.current.identityPrivate,
      channel.peer.identityPublicKey,
      meRef.current.id,
      channel.peer.id
    );
    dmKeys.current.set(channel.id, key);
    return key;
  }, []);

  // Ensure we hold the current-epoch channel key. Strategy, in order:
  //   1. unwrap a copy the server already holds for us
  //   2. ask an online member to wrap it for us (and wait briefly)
  //   3. only if no key exists anywhere yet, mint one (we're the first member)
  // If a key exists but every holder is offline, return null and wait — never
  // mint a second key, which would fork the channel.
  const acquireChannelKey = useCallback(async (channel, members) => {
    const epoch = channel.keyEpoch || 1;
    const cacheId = `${channel.id}:${epoch}`;
    if (chanKeys.current.has(cacheId)) return chanKeys.current.get(cacheId);

    let exists = false;
    try {
      const res = await api.getKey(channel.id);
      exists = !!res.exists;
      if (res.wrapped && res.wrapped.epoch === (res.keyEpoch || epoch)) {
        const unwrapped = await E.unwrapChannelKey(res.wrapped.wrappedKey, keyring.current.identityPrivate);
        chanKeys.current.set(`${channel.id}:${res.wrapped.epoch}`, unwrapped);
        return unwrapped;
      }
    } catch {
      /* fall through */
    }

    // Ask any online member who holds the key to wrap it for us.
    const got = await new Promise((resolve) => {
      keyWaiters.current.set(channel.id, resolve);
      socket.current?.send({
        type: "keyRequest",
        channelId: channel.id,
        epoch,
        identityPublicKey: meRef.current.identityPublicKey,
      });
      setTimeout(() => {
        if (keyWaiters.current.get(channel.id) === resolve) {
          keyWaiters.current.delete(channel.id);
          resolve(false);
        }
      }, 1600);
    });
    if (got) {
      try {
        const res = await api.getKey(channel.id);
        if (res.wrapped) {
          const unwrapped = await E.unwrapChannelKey(res.wrapped.wrappedKey, keyring.current.identityPrivate);
          chanKeys.current.set(`${channel.id}:${res.wrapped.epoch}`, unwrapped);
          return unwrapped;
        }
      } catch {
        /* fall through */
      }
    }

    // A key already exists but no online member could hand it over: wait.
    if (exists) return null;

    // We're the first member — mint the channel key and wrap it to everyone.
    const fresh = await E.generateChannelKey();
    const list = members || (await api.members(channel.id)).members;
    const wraps = [];
    for (const m of list) {
      if (!m.identityPublicKey) continue;
      wraps.push({ userId: m.id, wrappedKey: await E.wrapChannelKey(fresh.raw, m.identityPublicKey) });
    }
    try {
      await api.putKey(channel.id, epoch, wraps);
    } catch {
      /* even if upload fails we can still use it locally */
    }
    chanKeys.current.set(cacheId, fresh);
    return fresh;
  }, []);

  const keyForEpoch = useCallback(
    async (channel, members, epoch) => {
      if (channel.kind === "dm") return dmKeyFor(channel);
      const cached = chanKeys.current.get(`${channel.id}:${epoch}`);
      if (cached) return cached.key ? cached.key : cached;
      if (epoch === (channel.keyEpoch || 1)) {
        const k = await acquireChannelKey(channel, members);
        if (!k) return null;
        return k.key ? k.key : k;
      }
      return null; // an older epoch we never held
    },
    [dmKeyFor, acquireChannelKey]
  );

  /* ---- decryption ------------------------------------------------------- */

  const decryptList = useCallback(
    async (channel, members, rawMessages) => {
      const out = [];
      for (const m of rawMessages) {
        let text = null;
        let verified = false;
        let error = false;
        try {
          const key = await keyForEpoch(channel, members, m.keyEpoch || 1);
          if (!key) {
            error = true;
          } else {
            const r = await E.decryptMessage(
              key,
              m.iv,
              m.ciphertext,
              signerKeyFor(channel, m.senderId)
            );
            text = r.text;
            verified = r.verified;
          }
        } catch {
          error = true;
        }
        out.push({ ...m, text, verified, error });
      }
      return out;
    },
    [keyForEpoch, signerKeyFor]
  );

  /* ---- channel selection ------------------------------------------------ */

  const openChannel = useCallback(
    async (channel) => {
      setActiveId(channel.id);
      activeRef.current = channel;
      setMessages([]);
      setUnread((u) => ({ ...u, [channel.id]: 0 }));
      try {
        let members = [];
        if (channel.kind === "dm") {
          members = [
            { ...channel.peer },
            meRef.current && {
              id: meRef.current.id,
              username: meRef.current.username,
              displayName: meRef.current.displayName,
              fingerprint: meRef.current.fingerprint,
              signingPublicKey: meRef.current.signingPublicKey,
              identityPublicKey: meRef.current.identityPublicKey,
              role: "member",
            },
          ].filter(Boolean);
        } else {
          members = (await api.members(channel.id)).members;
        }
        membersCache.current.set(channel.id, members);
        setChannelMeta({ channel, members });

        const raw = (await api.messages(channel.id)).messages;
        const decrypted = await decryptList(channel, members, raw);
        if (activeRef.current?.id === channel.id) setMessages(decrypted);
      } catch (e) {
        flash("error", "Couldn't open channel: " + (e.code || e.message));
      }
    },
    [decryptList]
  );

  /* ---- sending ---------------------------------------------------------- */

  const sendMessage = useCallback(
    async (text, ttlMs) => {
      const channel = activeRef.current;
      if (!channel || !text.trim()) return;
      try {
        const members = membersCache.current.get(channel.id);
        const key = await keyForEpoch(channel, members, channel.keyEpoch || 1);
        if (!key) {
          flash("error", "Encryption key unavailable for this channel yet.");
          return;
        }
        const { iv, ciphertext } = await E.encryptMessage(key, text, keyring.current.signingPrivate);
        const payload = { iv, ciphertext, keyEpoch: channel.keyEpoch || 1, ttlMs: ttlMs || undefined };
        if (socket.current?.open) {
          socket.current.send({ type: "send", channelId: channel.id, ...payload });
        } else {
          const { message } = await api.sendMessage(channel.id, payload);
          const [decrypted] = await decryptList(channel, members, [message]);
          setMessages((prev) => [...prev, decrypted]);
        }
      } catch (e) {
        flash("error", "Send failed: " + (e.code || e.message));
      }
    },
    [keyForEpoch, decryptList]
  );

  const sendTyping = useCallback(() => {
    const channel = activeRef.current;
    if (channel && socket.current?.open)
      socket.current.send({ type: "typing", channelId: channel.id });
  }, []);

  /* ---- key rotation ----------------------------------------------------- */

  const rotateKey = useCallback(async () => {
    const channel = activeRef.current;
    if (!channel || channel.kind === "dm") return;
    try {
      const members = (await api.members(channel.id)).members;
      const newEpoch = (channel.keyEpoch || 1) + 1;
      const fresh = await E.generateChannelKey();
      const wraps = [];
      for (const m of members) {
        if (!m.identityPublicKey) continue;
        wraps.push({ userId: m.id, wrappedKey: await E.wrapChannelKey(fresh.raw, m.identityPublicKey) });
      }
      await api.putKey(channel.id, newEpoch, wraps);
      chanKeys.current.set(`${channel.id}:${newEpoch}`, fresh);
      const updated = { ...channel, keyEpoch: newEpoch };
      activeRef.current = updated;
      setChannelMeta((cm) => (cm ? { ...cm, channel: updated } : cm));
      bumpSpaceChannel(channel.id, newEpoch);
      flash("ok", "Channel key rotated. New epoch " + newEpoch + ".");
    } catch (e) {
      flash("error", "Rotation failed: " + (e.code || e.message));
    }
  }, []);

  const bumpSpaceChannel = (channelId, epoch) => {
    setSpaces((s) => ({
      ...s,
      servers: s.servers.map((sv) => ({
        ...sv,
        channels: sv.channels.map((c) => (c.id === channelId ? { ...c, keyEpoch: epoch } : c)),
      })),
    }));
  };

  /* ---- websocket -------------------------------------------------------- */

  const handleEvent = useCallback(
    async (msg) => {
      switch (msg.type) {
        case "ready":
          setSocketUp(true);
          break;
        case "presence_bulk":
          setPresence(new Set(msg.online));
          break;
        case "presence":
          setPresence((prev) => {
            const next = new Set(prev);
            msg.status === "offline" ? next.delete(msg.userId) : next.add(msg.userId);
            return next;
          });
          break;
        case "typing":
          setTyping((t) => ({
            ...t,
            [msg.channelId]: { ...(t[msg.channelId] || {}), [msg.userId]: Date.now() },
          }));
          break;
        case "message": {
          const m = msg.message;
          const channel =
            activeRef.current?.id === m.channelId
              ? activeRef.current
              : findChannel(m.channelId);
          if (!channel) break;
          if (activeRef.current?.id === m.channelId) {
            const members = membersCache.current.get(channel.id);
            const [decrypted] = await decryptList(channel, members, [m]);
            setMessages((prev) =>
              prev.some((x) => x.id === m.id) ? prev : [...prev, decrypted]
            );
            setTyping((t) => {
              if (!t[m.channelId]) return t;
              const copy = { ...t[m.channelId] };
              delete copy[m.senderId];
              return { ...t, [m.channelId]: copy };
            });
          } else if (m.senderId !== meRef.current?.id) {
            setUnread((u) => ({ ...u, [m.channelId]: (u[m.channelId] || 0) + 1 }));
          }
          break;
        }
        case "keyRequest": {
          // Someone needs the channel key; if we hold it, wrap it for them.
          const held = chanKeys.current.get(`${msg.channelId}:${msg.epoch}`);
          if (held && msg.identityPublicKey) {
            const wrappedKey = await E.wrapChannelKey(held.raw, msg.identityPublicKey);
            socket.current?.send({
              type: "keyProvide",
              channelId: msg.channelId,
              forUserId: msg.fromUserId,
              epoch: msg.epoch,
              wrappedKey,
            });
          }
          break;
        }
        case "keyUpdate": {
          const waiter = keyWaiters.current.get(msg.channelId);
          if (waiter) {
            keyWaiters.current.delete(msg.channelId);
            waiter(true);
          }
          if (activeRef.current?.id === msg.channelId) {
            // Refresh key + reload history under the (possibly new) epoch.
            openChannel(activeRef.current);
          }
          break;
        }
        default:
          break;
      }
    },
    [decryptList, openChannel]
  );

  const findChannel = (channelId) => {
    for (const s of spacesRef.current.servers)
      for (const c of s.channels) if (c.id === channelId) return c;
    for (const d of spacesRef.current.dms) if (d.id === channelId) return d;
    return null;
  };

  const spacesRef = useRef(spaces);
  useEffect(() => {
    spacesRef.current = spaces;
  }, [spaces]);
  useEffect(() => {
    meRef.current = me;
  }, [me]);

  const startSocket = useCallback(() => {
    if (!session.token) return;
    let closed = false;
    const s = connectSocket(session.token, {
      onEvent: handleEvent,
      onClose: () => {
        setSocketUp(false);
        if (!closed) setTimeout(() => phaseRef.current === "ready" && startSocket(), 1500);
      },
    });
    socket.current = s;
    return () => {
      closed = true;
      s.close();
    };
  }, [handleEvent]);

  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  /* ---- bootstrap after auth -------------------------------------------- */

  const enter = useCallback(
    async (user) => {
      setMe(user);
      meRef.current = user;
      setPhase("ready");
      startSocket();
      try {
        const sp = await api.spaces();
        setSpaces(sp);
        spacesRef.current = sp;
        const first = sp.servers[0]?.channels?.find((c) => c.kind === "text") || sp.dms[0];
        if (first) openChannel(first);
      } catch (e) {
        flash("error", "Failed to load spaces: " + (e.code || e.message));
      }
    },
    [startSocket, openChannel]
  );

  /* ---- auth actions ----------------------------------------------------- */

  const actions = {
    async register(username, displayName, password) {
      if (!E.CRYPTO_OK) throw new Error("Web Crypto unavailable (needs HTTPS or localhost).");
      const salt = E.b64(crypto.getRandomValues(new Uint8Array(16)));
      const { kdf } = await fetch("/api/kdf-params").then((r) => r.json());
      const iterations = kdf.iterations;
      const { authSecret, vaultKey } = await E.deriveFromPassword(password, salt, iterations);
      const identity = await E.generateIdentity();
      const vault = await E.sealVault(identity.keys, vaultKey);
      const res = await api.register({
        username,
        displayName,
        kdfSalt: salt,
        kdfIterations: iterations,
        authSecret,
        identityPublicKey: identity.identityPublicKey,
        signingPublicKey: identity.signingPublicKey,
        fingerprint: identity.fingerprint,
        vault,
      });
      keyring.current = {
        identityPrivate: identity.keys.identityPrivate,
        signingPrivate: identity.keys.signingPrivate,
      };
      setPendingReg({
        setupToken: res.setupToken,
        totp: res.totp,
        username,
        displayName,
        identityPublicKey: identity.identityPublicKey,
        signingPublicKey: identity.signingPublicKey,
        fingerprint: identity.fingerprint,
      });
    },

    async confirmRegistration(code) {
      const { token, user } = await api.confirm2fa(code, pendingReg.setupToken);
      session.token = token;
      session.username = pendingReg.username;
      setPendingReg(null);
      await enter(user);
    },

    async login(username, password) {
      if (!E.CRYPTO_OK) throw new Error("Web Crypto unavailable (needs HTTPS or localhost).");
      const pre = await api.prelogin(username);
      const { authSecret, vaultKey } = await E.deriveFromPassword(
        password,
        pre.salt,
        pre.kdf.iterations
      );
      const res = await api.login(username, authSecret);
      if (res.mfaRequired) {
        setPendingMfa({ mfaToken: res.mfaToken, username, vaultKey });
        return { mfaRequired: true };
      }
      session.token = res.token;
      session.username = username;
      keyring.current = await E.openVault(res.user.vault, vaultKey);
      await enter(res.user);
      return { mfaRequired: false };
    },

    async completeLogin(code) {
      const { mfaToken, username, vaultKey } = pendingMfa;
      const { token, user } = await api.login2fa(code, mfaToken);
      session.token = token;
      session.username = username;
      keyring.current = await E.openVault(user.vault, vaultKey);
      setPendingMfa(null);
      await enter(user);
    },

    async unlock(password) {
      const username = session.username;
      const pre = await api.prelogin(username);
      const { vaultKey } = await E.deriveFromPassword(password, pre.salt, pre.kdf.iterations);
      const { user } = await api.me(); // validates the stored token
      keyring.current = await E.openVault(user.vault, vaultKey); // throws on wrong password
      await enter(user);
    },

    async logout() {
      try {
        await api.logout();
      } catch {
        /* ignore */
      }
      session.clear();
      keyring.current = null;
      chanKeys.current.clear();
      dmKeys.current.clear();
      membersCache.current.clear();
      socket.current?.close();
      setMe(null);
      setSpaces({ servers: [], dms: [] });
      setActiveId(null);
      setChannelMeta(null);
      setMessages([]);
      setPhase("auth");
    },

    cancelPending() {
      setPendingReg(null);
      setPendingMfa(null);
      session.clear();
      keyring.current = null;
      setPhase("auth");
    },

    openChannel,
    sendMessage,
    sendTyping,
    rotateKey,

    async createServer(name, icon) {
      const { server } = await api.createServer(name, icon);
      setSpaces((s) => ({ ...s, servers: [...s.servers, server] }));
      const ch = server.channels.find((c) => c.kind === "text");
      if (ch) openChannel(ch);
      return server;
    },
    async joinServer(code) {
      const { server } = await api.joinServer(code);
      setSpaces((s) => ({
        ...s,
        servers: s.servers.some((x) => x.id === server.id)
          ? s.servers.map((x) => (x.id === server.id ? server : x))
          : [...s.servers, server],
      }));
      const ch = server.channels.find((c) => c.kind === "text");
      if (ch) openChannel(ch);
      return server;
    },
    async createChannel(serverId, name, kind) {
      const { channel } = await api.createChannel(serverId, name, kind);
      setSpaces((s) => ({
        ...s,
        servers: s.servers.map((sv) =>
          sv.id === serverId ? { ...sv, channels: [...sv.channels, channel] } : sv
        ),
      }));
      if (channel.kind === "text") openChannel(channel);
      return channel;
    },
    async openDm(username) {
      const { channel } = await api.openDm(username);
      setSpaces((s) => ({
        ...s,
        dms: s.dms.some((d) => d.id === channel.id) ? s.dms : [...s.dms, channel],
      }));
      openChannel(channel);
      return channel;
    },
    async searchUsers(query) {
      return (await api.users(query)).users;
    },
  };

  // Decide initial phase once on mount.
  useEffect(() => {
    if (session.token && session.username) setPhase("locked");
    else setPhase("auth");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = {
    phase,
    me,
    spaces,
    activeId,
    channelMeta,
    messages,
    presence,
    typing,
    unread,
    socketUp,
    banner,
    pendingReg,
    pendingMfa,
    cryptoOk: E.CRYPTO_OK,
    ...actions,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
