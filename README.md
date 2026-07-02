# 🔐 Enclave

**Live demo:** https://enclave-demo.fly.dev — register a throwaway account,
join a server with invite code `aegis`, and click the 👁 icon to see the
ciphertext the server stores. (Demo instance: don't put real secrets in it.)

**End-to-end encrypted, Discord-style communities.** A full-stack reference
implementation where the cryptography is real: messages are encrypted in the
browser with the Web Crypto API, and the server only ever stores ciphertext.

This is a working monorepo you can run locally — a React client, a Node gateway
(REST + WebSocket), and a SQLite database — not a mockup. Direct messages are a
fully robust 1:1 E2EE channel; group channels demonstrate a wrapped-key
architecture with live key exchange over WebSocket.

---

## Quick start

**Prerequisites:** Node.js 22.5+ and npm (no compilers needed — storage uses
Node's built-in SQLite).

```bash
# from the repo root
npm install          # installs client + server (npm workspaces)
npm run dev          # starts the gateway (:8787) and the client (:5173)
```

Then open **http://localhost:5173**.

> Web Crypto requires a secure context, so use `localhost` (which counts) or
> serve over HTTPS. Opening the built files from `file://` will not work.

### Try it end to end

1. **Create an account.** You'll generate your identity keys in-browser and set
   up two-factor auth. A live TOTP code is shown on screen so you can complete
   enrollment without a phone (in production this comes from your authenticator
   app).
2. **Join a demo server.** Use the **+** button → *Join by invite* → `aegis` or
   `redwood`.
3. **See the encryption.** Send a message, then click the 👁 (eye) icon in the
   channel header — or "show ciphertext" under any message — to see the exact
   AES-256-GCM bytes the server stores.
4. **Test real E2EE between two people.** Open a second browser (or a private
   window), register a *different* account, and start a DM. Each side derives
   the shared key independently via ECDH — the server never sees it. Try
   revealing the ciphertext on both ends.
5. **Rotate keys / self-destruct.** Use the 🔄 icon to rotate a channel key, or
   the 🔥 icon in the composer to send a self-destructing message.

To reset everything, stop the server and delete `server/data/enclave.db`.

---

## Deploy (public demo)

The repo ships with a `Dockerfile` and `fly.toml` for a one-container deploy:
in production the gateway serves the built client, so a single process hosts
the whole app.

```bash
# Fly.io (free-tier friendly)
fly launch --copy-config --no-deploy       # create the app from fly.toml
fly volumes create enclave_data --size 1   # persists the SQLite db
fly secrets set ENCLAVE_SECRET=$(openssl rand -base64 48)
fly deploy
```

Any Docker host works the same way — build the image, mount a volume at
`/app/server/data`, and set `ENCLAVE_SECRET`. TLS is required (Web Crypto
needs a secure context); Fly provides it automatically.

---

## What the server can and cannot see

| The server stores / sees | The server never sees |
| --- | --- |
| Ciphertext + IV of every message | Message plaintext |
| Public keys + key fingerprints | Any private key |
| An encrypted "vault" blob per user | Your password or vault key |
| A slow hash of a derived auth secret | Your password |
| Wrapped (encrypted) channel keys | Unwrapped channel keys |
| Who is a member of what, timestamps | — |

Everything sensitive is encrypted or hashed on the client before it is sent.

---

## Security model

### Password → keys

Your password never leaves the device. It is stretched with **PBKDF2-SHA256
(210,000 iterations)** into a master key, from which two independent values are
derived with HKDF:

```
                     ┌── HKDF("enclave-auth")  ─▶ authSecret  → sent to server,
password ─PBKDF2─▶ master                                        stored as scrypt hash
                     └── HKDF("enclave-vault") ─▶ vaultKey    → stays on device
```

- The **auth secret** is the only thing the server uses to authenticate you, and
  it is stored behind **scrypt** (N=2¹⁵). A database leak does not reveal your
  password or your keys.
- The **vault key** encrypts your private keys (see below) and is never
  transmitted.
- Before login, the client fetches your KDF salt from `/api/auth/prelogin`. For
  unknown usernames the server returns a deterministic, plausible salt so the
  endpoint does not reveal whether an account exists.

### Identity & the key vault

On registration the client generates two P-256 key pairs:

- **ECDH P-256** — message key agreement
- **ECDSA P-256** — message signatures (sender authenticity)

The private keys are serialized, encrypted with the vault key
(**AES-256-GCM**), and stored server-side as an opaque blob so you can log in
from another device. Only a client holding your password can open it. On reload
the app stays **locked** until you re-enter your password to decrypt the
vault — private keys are never persisted in the clear.

Your **fingerprint** is the SHA-256 of your identity public key. Share it out of
band (the "safety number" in a member's profile) to defeat a
key-substitution attack by a malicious server.

### Direct messages (fully robust)

A shared key is derived with **ECDH** from your private key and your
correspondent's public key; both sides compute the same secret, domain-separated
by the sorted pair of user IDs via HKDF. Messages are **AES-256-GCM** with a
fresh 96-bit IV and an **ECDSA** signature. There is no key-distribution
problem: the server is never in a position to compute the key.

### Group channels (wrapped keys)

Each channel has a random **AES-256-GCM** key. It is wrapped to every member
using **ECIES** (an ephemeral ECDH to the member's public key → HKDF →
AES-GCM), and the server stores only the wrapped blobs. The first member mints
the key; a member who joins later requests it over WebSocket and any online
holder re-wraps it for them. **Rotating** a key bumps an epoch, generates a new
key, and re-wraps it to all members; old messages remain readable under the old
epoch.

> **Honest limitation:** if a channel key exists but every member who holds it
> is offline, a new member sees "waiting for the channel key" until a holder
> comes online. The client deliberately never mints a second key (which would
> fork the channel). This is the inherent bootstrapping property of group E2EE;
> production systems solve it with server-assisted sender-key distribution
> (e.g. MLS) or by keeping key material available.

### Two-factor authentication

Standard **RFC 6238 TOTP** (HMAC-SHA1, 30s step, 6 digits), verified
server-side with a ±1 step window. Works with any authenticator app.

### Sessions

Login issues an opaque, HMAC-signed, revocable token stored (hashed) in a
`sessions` table. The two-factor step is enforced by a token *scope*
(`setup` → `mfa` → `full`); protected routes and the WebSocket require `full`.

---

## Threat model

**Enclave (as built) protects against:**

- A curious or breached server operator reading message contents — the server
  holds only ciphertext and public keys.
- Database theft — passwords are behind PBKDF2+scrypt; private keys are behind
  AES-GCM sealed with a key the server never sees.
- Network eavesdroppers (assuming TLS in front) and tampering — AES-GCM is
  authenticated; messages are signed.
- Credential stuffing / password reuse leaking the plaintext password — it never
  leaves the device.

**It does _not_ (yet) protect against, and you must address before production:**

- **A malicious server substituting public keys** (an active MITM). Mitigated
  only if users verify fingerprints out of band. Add trust-on-first-use pinning
  and a real verification UX.
- **Lack of forward secrecy in DMs.** DM keys are static ECDH; compromise of a
  long-term key exposes past messages. Replace with a **Double Ratchet** for
  forward secrecy and post-compromise security.
- **Metadata exposure.** The server sees who talks to whom and when. Real
  privacy requires metadata-minimizing design (sealed sender, etc.).
- **XSS = game over.** The session token lives in `localStorage` for simplicity;
  a script-injection bug could exfiltrate it and the in-memory keys. Ship a
  strict CSP, and prefer httpOnly cookies + a hardened key store.
- **No rate limiting, CSRF hardening, account recovery, or key backup/rotation
  policy.** All required for real use.
- **Unaudited cryptography.** The primitives are standard and the flows are
  implemented carefully, but this code has **not** had an independent security
  review. Do not protect real secrets with it until it has.

**Hardening checklist:** independent audit · out-of-band fingerprint
verification + key pinning · Double Ratchet for messages · httpOnly cookies /
hardened key storage · strict CSP · TLS + HSTS (cert pinning for native
clients) · rate limiting + abuse controls · account recovery & key backup ·
secure `ENCLAVE_SECRET` management.

---

## Architecture

```
┌────────────────────────────┐         ┌──────────────────────────────┐
│  client/  (Vite + React)   │  HTTPS  │  server/  (Node, Express, ws) │
│                            │◀───────▶│                              │
│  crypto.js  Web Crypto     │   REST  │  auth.js   register/login/2FA │
│  store.jsx  keys in memory │   + WS  │  api.js    spaces/keys/msgs   │
│  Chat.jsx   UI             │         │  gateway.js realtime relay    │
└────────────────────────────┘         │  crypto.js scrypt/TOTP/tokens │
        encrypts here                   │  db.js     SQLite (ciphertext)│
                                        └──────────────────────────────┘
```

- **Client:** Vite + React 18. All cryptography in `src/crypto.js`. Private keys
  live only in memory (`src/store.jsx`); only the opaque token and username are
  persisted. Dev server proxies `/api` and `/ws` to the gateway.
- **Server:** Node (ESM), Express, `ws`, and `node:sqlite` (Node's built-in
  SQLite — zero native dependencies). Auth is
  dependency-light and built on `node:crypto` (scrypt, HKDF, HMAC). The server
  performs **no** message cryptography — it stores and relays ciphertext.

### Project structure

```
enclave/
├── package.json            # workspaces + `npm run dev`
├── server/
│   └── src/
│       ├── index.js        # Express + WebSocket bootstrap
│       ├── config.js       # env + KDF params
│       ├── crypto.js       # scrypt, RFC 6238 TOTP, signed tokens
│       ├── db.js           # SQLite schema + demo seed
│       ├── auth.js         # prelogin, register, 2FA, sessions
│       ├── api.js          # users, spaces, channels, wrapped keys, messages
│       └── gateway.js      # realtime relay, presence, typing, key exchange
└── client/
    └── src/
        ├── crypto.js       # PBKDF2, vault, ECDH DMs, ECIES channel keys, AES-GCM, ECDSA
        ├── api.js          # HTTP + WebSocket client
        ├── store.jsx       # auth/lock lifecycle, key management, realtime
        ├── ui.jsx          # shared UI primitives
        ├── Auth.jsx        # login / register / 2FA / unlock
        ├── Chat.jsx        # servers, channels, DMs, message stream
        └── App.jsx         # phase router
```

### Configuration

Copy `.env.example` to `server/.env` (optional for local dev). The important one
for production is `ENCLAVE_SECRET`, which signs session tokens and derives the
prelogin salt pepper:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

---

## Notes

- Voice channels are intentionally stubbed (labeled "soon") — the focus here is
  encrypted text and the key management around it.
- Because everything sensitive is encrypted client-side, message search and
  server-side moderation are deliberately out of scope; those require designs
  that don't break the E2EE guarantee.

Built as a demonstration of how end-to-end encryption fits into a familiar
chat UX. The cryptography is real; treat the surrounding app as a starting
point, not a finished secure product.
