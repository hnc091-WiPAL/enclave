/* HTTP + WebSocket client for the Enclave gateway.
 *
 * Only the opaque session token and username are persisted (localStorage) so
 * the session survives a reload. The vault key and private keys are NEVER
 * persisted — on reload the app is "locked" until the password unlocks the
 * vault again. */

const TOKEN_KEY = "enclave.token";
const USER_KEY = "enclave.username";

export const session = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  set token(v) {
    v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY);
  },
  get username() {
    return localStorage.getItem(USER_KEY);
  },
  set username(v) {
    v ? localStorage.setItem(USER_KEY, v) : localStorage.removeItem(USER_KEY);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

async function req(method, path, body, tokenOverride) {
  const headers = { "Content-Type": "application/json" };
  const token = tokenOverride ?? session.token;
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) {
    throw Object.assign(new Error(data.error || res.statusText), {
      status: res.status,
      code: data.error,
    });
  }
  return data;
}

export const api = {
  prelogin: (username) => req("POST", "/api/auth/prelogin", { username }),
  register: (payload) => req("POST", "/api/auth/register", payload),
  confirm2fa: (code, setupToken) =>
    req("POST", "/api/auth/2fa/confirm", { code }, setupToken),
  login: (username, authSecret) =>
    req("POST", "/api/auth/login", { username, authSecret }),
  login2fa: (code, mfaToken) =>
    req("POST", "/api/auth/2fa/login", { code }, mfaToken),
  me: () => req("GET", "/api/auth/me"),
  logout: () => req("POST", "/api/auth/logout"),

  users: (query) =>
    req("GET", "/api/users?query=" + encodeURIComponent(query || "")),
  spaces: () => req("GET", "/api/spaces"),
  createServer: (name, icon) => req("POST", "/api/servers", { name, icon }),
  joinServer: (inviteCode) => req("POST", "/api/servers/join", { inviteCode }),
  createChannel: (serverId, name, kind) =>
    req("POST", `/api/servers/${serverId}/channels`, { name, kind }),
  openDm: (username) => req("POST", "/api/dms", { username }),

  members: (channelId) => req("GET", `/api/channels/${channelId}/members`),
  getKey: (channelId) => req("GET", `/api/channels/${channelId}/key`),
  putKey: (channelId, epoch, wraps) =>
    req("POST", `/api/channels/${channelId}/key`, { epoch, wraps }),
  messages: (channelId, limit = 60) =>
    req("GET", `/api/channels/${channelId}/messages?limit=${limit}`),
  sendMessage: (channelId, payload) =>
    req("POST", `/api/channels/${channelId}/messages`, payload),
};

/* WebSocket with auto-reconnect handled by the caller via onClose. */
export function connectSocket(token, { onEvent, onOpen, onClose }) {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({ type: "auth", token }));
    onOpen?.();
  });
  ws.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    onEvent?.(msg);
  });
  ws.addEventListener("close", () => onClose?.());
  return {
    send: (obj) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(obj)),
    close: () => ws.close(),
    get open() {
      return ws.readyState === WebSocket.OPEN;
    },
  };
}
