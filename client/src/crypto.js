/* ============================================================================
 * Enclave client cryptography — all real, all in the browser (Web Crypto API).
 *
 *   Password  ──PBKDF2─▶ masterKey ──HKDF─┬─▶ authSecret  (sent to server)
 *                                         └─▶ vaultKey    (never leaves device)
 *
 *   Identity: ECDH P-256 (message key agreement) + ECDSA P-256 (signatures).
 *   Private keys live only on the client, encrypted at rest inside the vault.
 *
 *   DMs:      ECDH(my_priv, peer_pub) ─HKDF─▶ AES-256-GCM conversation key.
 *   Channels: random AES-256-GCM key, wrapped to each member with ECIES
 *             (ephemeral ECDH ➜ HKDF ➜ AES-GCM). Server stores only ciphertext.
 * ==========================================================================*/

const subtle = globalThis.crypto?.subtle;
export const CRYPTO_OK = !!subtle;

/* ---- encoding ----------------------------------------------------------- */

const enc = new TextEncoder();
const dec = new TextDecoder();

export const b64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};
export const unb64 = (str) => {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const hex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export function formatFingerprint(hexStr) {
  return (hexStr.match(/.{1,4}/g) || []).join(" ").toUpperCase();
}

export async function sha256Hex(bytes) {
  const digest = await subtle.digest("SHA-256", bytes);
  return hex(digest);
}

/* ---- password → keys ---------------------------------------------------- */

async function pbkdf2Bits(password, saltBytes, iterations) {
  const base = await subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations },
      base,
      256
    )
  );
}

async function hkdf(masterBits, info, { bits = 256, aes = false } = {}) {
  const base = await subtle.importKey("raw", masterBits, "HKDF", false, ["deriveBits", "deriveKey"]);
  const params = {
    name: "HKDF",
    hash: "SHA-256",
    salt: new Uint8Array(0),
    info: enc.encode(info),
  };
  if (aes) {
    return subtle.deriveKey(params, base, { name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
  }
  return new Uint8Array(await subtle.deriveBits(params, base, bits));
}

// Returns { authSecret (base64, for the server), vaultKey (CryptoKey, local only) }.
export async function deriveFromPassword(password, saltB64, iterations) {
  const master = await pbkdf2Bits(password, unb64(saltB64), iterations);
  const authSecret = b64(await hkdf(master, "enclave-auth-v1", { bits: 256 }));
  const vaultKey = await hkdf(master, "enclave-vault-v1", { aes: true });
  return { authSecret, vaultKey };
}

/* ---- identity keys ------------------------------------------------------ */

export async function generateIdentity() {
  const ecdh = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const ecdsa = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const identityPub = b64(await subtle.exportKey("spki", ecdh.publicKey));
  const signingPub = b64(await subtle.exportKey("spki", ecdsa.publicKey));
  const fingerprint = await sha256Hex(unb64(identityPub));
  return {
    keys: {
      identityPrivate: ecdh.privateKey,
      identityPublic: ecdh.publicKey,
      signingPrivate: ecdsa.privateKey,
      signingPublic: ecdsa.publicKey,
    },
    identityPublicKey: identityPub,
    signingPublicKey: signingPub,
    fingerprint,
  };
}

async function importEcdhPublic(spkiB64) {
  return subtle.importKey("spki", unb64(spkiB64), { name: "ECDH", namedCurve: "P-256" }, false, []);
}
async function importEcdsaPublic(spkiB64) {
  return subtle.importKey("spki", unb64(spkiB64), { name: "ECDSA", namedCurve: "P-256" }, false, [
    "verify",
  ]);
}

/* ---- vault (encrypted private keys) ------------------------------------- */

// Encrypt the identity private keys under the password-derived vault key so
// they can be restored on another device. The server stores only this blob.
export async function sealVault(keys, vaultKey) {
  const payload = {
    identityPrivate: b64(await subtle.exportKey("pkcs8", keys.identityPrivate)),
    signingPrivate: b64(await subtle.exportKey("pkcs8", keys.signingPrivate)),
  };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, vaultKey, enc.encode(JSON.stringify(payload)));
  return b64(enc.encode(JSON.stringify({ iv: b64(iv), ct: b64(ct) })));
}

export async function openVault(vaultBlobB64, vaultKey) {
  const { iv, ct } = JSON.parse(dec.decode(unb64(vaultBlobB64)));
  const plain = await subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, vaultKey, unb64(ct));
  const { identityPrivate, signingPrivate } = JSON.parse(dec.decode(plain));
  const identityKey = await subtle.importKey(
    "pkcs8",
    unb64(identityPrivate),
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const signingKey = await subtle.importKey(
    "pkcs8",
    unb64(signingPrivate),
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign"]
  );
  return { identityPrivate: identityKey, signingPrivate: signingKey };
}

/* ---- DM conversation keys (static ECDH) --------------------------------- */

// Domain-separate by the sorted pair of user ids so both parties derive the
// same key regardless of who initiates.
export async function deriveDmKey(myIdentityPrivate, peerIdentityPublicKeyB64, idA, idB) {
  const peerPub = await importEcdhPublic(peerIdentityPublicKeyB64);
  const shared = new Uint8Array(
    await subtle.deriveBits({ name: "ECDH", public: peerPub }, myIdentityPrivate, 256)
  );
  const info = "enclave-dm-v1:" + [idA, idB].sort().join(":");
  return hkdf(shared, info, { aes: true });
}

/* ---- channel keys (ECIES wrap) ------------------------------------------ */

export async function generateChannelKey() {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  return { raw, key };
}

async function importRawAesKey(raw) {
  return subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

// Wrap raw channel-key bytes to a member's ECDH public key (ephemeral ECDH).
export async function wrapChannelKey(rawKeyBytes, recipientPublicKeyB64) {
  const recipient = await importEcdhPublic(recipientPublicKeyB64);
  const ephemeral = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ]);
  const shared = new Uint8Array(
    await subtle.deriveBits({ name: "ECDH", public: recipient }, ephemeral.privateKey, 256)
  );
  const wrapKey = await hkdf(shared, "enclave-channel-wrap-v1", { aes: true });
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, wrapKey, rawKeyBytes);
  const ephemeralPub = b64(await subtle.exportKey("spki", ephemeral.publicKey));
  return JSON.stringify({ ephemeralPub, iv: b64(iv), ct: b64(ct) });
}

// Unwrap a channel key that was wrapped to me.
export async function unwrapChannelKey(wrappedJson, myIdentityPrivate) {
  const { ephemeralPub, iv, ct } = JSON.parse(wrappedJson);
  const ephemeral = await importEcdhPublic(ephemeralPub);
  const shared = new Uint8Array(
    await subtle.deriveBits({ name: "ECDH", public: ephemeral }, myIdentityPrivate, 256)
  );
  const wrapKey = await hkdf(shared, "enclave-channel-wrap-v1", { aes: true });
  const raw = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, wrapKey, unb64(ct)));
  return { raw, key: await importRawAesKey(raw) };
}

/* ---- message encryption + sender signatures ----------------------------- */

// Returns { iv, ciphertext } where ciphertext is a base64 envelope carrying the
// AES-GCM ciphertext and (optionally) an ECDSA signature over it.
export async function encryptMessage(aesKey, plaintext, signingPrivate) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ctBuf = await subtle.encrypt({ name: "AES-GCM", iv }, aesKey, enc.encode(plaintext));
  const ctB64 = b64(ctBuf);
  let sig = null;
  if (signingPrivate) {
    const toSign = enc.encode(b64(iv) + "." + ctB64);
    sig = b64(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingPrivate, toSign));
  }
  const envelope = b64(enc.encode(JSON.stringify({ c: ctB64, s: sig })));
  return { iv: b64(iv), ciphertext: envelope };
}

// Returns { text, verified }. verified is true only if a signature was present
// and validated against the sender's signing public key.
export async function decryptMessage(aesKey, ivB64, envelopeB64, senderSigningKeyB64) {
  let c, s;
  try {
    ({ c, s } = JSON.parse(dec.decode(unb64(envelopeB64))));
  } catch {
    // Legacy / non-enveloped ciphertext.
    c = envelopeB64;
    s = null;
  }
  const plainBuf = await subtle.decrypt({ name: "AES-GCM", iv: unb64(ivB64) }, aesKey, unb64(c));
  const text = dec.decode(plainBuf);
  let verified = false;
  if (s && senderSigningKeyB64) {
    try {
      const key = await importEcdsaPublic(senderSigningKeyB64);
      verified = await subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        unb64(s),
        enc.encode(ivB64 + "." + c)
      );
    } catch {
      verified = false;
    }
  }
  return { text, verified };
}

// Convenience: pull the raw ciphertext bytes out of an envelope for display.
export function envelopeCiphertext(envelopeB64) {
  try {
    const { c } = JSON.parse(dec.decode(unb64(envelopeB64)));
    return c;
  } catch {
    return envelopeB64;
  }
}

/* ---- TOTP (browser) -----------------------------------------------------
 * Used only to render the live demo 2FA code on-screen so the flow can be
 * completed without a phone. In a real deployment this comes from the user's
 * authenticator app. Matches the server's RFC 6238 implementation. */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32ToBytes(secret) {
  const clean = secret.replace(/=+$/, "").toUpperCase().replace(/\s/g, "");
  let bits = "";
  for (const ch of clean) {
    const v = B32.indexOf(ch);
    if (v === -1) continue;
    bits += v.toString(2).padStart(5, "0");
  }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return new Uint8Array(out);
}

export async function totpNow(secretB32, step = 30, digits = 6) {
  const key = await subtle.importKey("raw", base32ToBytes(secretB32), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const counter = Math.floor(Date.now() / 1000 / step);
  const buf = new ArrayBuffer(8);
  new DataView(buf).setUint32(4, counter);
  const mac = new Uint8Array(await subtle.sign("HMAC", key, buf));
  const off = mac[mac.length - 1] & 0x0f;
  const bin =
    ((mac[off] & 0x7f) << 24) |
    ((mac[off + 1] & 0xff) << 16) |
    ((mac[off + 2] & 0xff) << 8) |
    (mac[off + 3] & 0xff);
  return (bin % 10 ** digits).toString().padStart(digits, "0");
}

export const totpRemaining = (step = 30) => step - (Math.floor(Date.now() / 1000) % step);
