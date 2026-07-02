import { useEffect, useMemo, useState } from "react";
import {
  ShieldCheck, Lock, KeyRound, Fingerprint as FpIcon, ArrowLeft, Eye, EyeOff,
  Smartphone, Check, AlertTriangle, Loader2,
} from "lucide-react";
import { useStore } from "./store.jsx";
import { Button, Field, inputStyle, Spinner, Fingerprint, Pill } from "./ui.jsx";
import { totpNow, totpRemaining } from "./crypto.js";

/* Password strength (rough, for UI feedback only) */
function scorePassword(pw) {
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(s, 4);
}
const STRENGTH = ["Too weak", "Weak", "Fair", "Good", "Strong"];
const STRENGTH_COLOR = ["#f0616d", "#f0616d", "#f5a524", "#34d399", "#34d399"];

/* Live demo TOTP code with countdown ring */
function LiveCode({ secret }) {
  const [code, setCode] = useState("······");
  const [remaining, setRemaining] = useState(30);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const c = await totpNow(secret);
        if (alive) setCode(c);
      } catch {
        /* ignore */
      }
      if (alive) setRemaining(totpRemaining());
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [secret]);
  const pct = (remaining / 30) * 100;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: 14,
        borderRadius: 12,
        background: "var(--abyss)",
        border: "1px solid var(--line)",
      }}
    >
      <div style={{ position: "relative", width: 42, height: 42 }}>
        <svg width="42" height="42" style={{ transform: "rotate(-90deg)" }}>
          <circle cx="21" cy="21" r="17" fill="none" stroke="var(--line)" strokeWidth="4" />
          <circle
            cx="21"
            cy="21"
            r="17"
            fill="none"
            stroke="var(--brand)"
            strokeWidth="4"
            strokeDasharray={2 * Math.PI * 17}
            strokeDashoffset={2 * Math.PI * 17 * (1 - pct / 100)}
            strokeLinecap="round"
            style={{ transition: "stroke-dashoffset 1s linear" }}
          />
        </svg>
        <div
          className="mono"
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeItems: "center",
            fontSize: 12,
            color: "var(--muted)",
          }}
        >
          {remaining}
        </div>
      </div>
      <div>
        <div className="mono" style={{ fontSize: 26, letterSpacing: 6, fontWeight: 700 }}>
          {code}
        </div>
        <div style={{ fontSize: 11, color: "var(--faint)" }}>
          Live demo code — in production this comes from your phone
        </div>
      </div>
    </div>
  );
}

function Panel({ children }) {
  return (
    <div
      style={{
        width: "100%",
        maxWidth: 420,
        background: "var(--raised)",
        border: "1px solid var(--line)",
        borderRadius: 18,
        padding: 26,
        boxShadow: "0 30px 80px rgba(0,0,0,0.45)",
      }}
      className="ec-fade"
    >
      {children}
    </div>
  );
}

export default function Auth() {
  const store = useStore();
  const { pendingReg, pendingMfa, cryptoOk } = store;

  if (pendingReg) return <Enroll2FA />;
  if (pendingMfa) return <Login2FA />;
  if (store.phase === "locked") return <Unlock />;
  return <LoginRegister cryptoOk={cryptoOk} />;
}

function Shell({ children }) {
  return (
    <div
      style={{
        minHeight: "100%",
        display: "grid",
        placeItems: "center",
        padding: 20,
        background:
          "radial-gradient(1100px 600px at 20% -10%, rgba(108,114,240,0.16), transparent 60%)," +
          "radial-gradient(900px 500px at 100% 110%, rgba(52,211,153,0.10), transparent 55%), var(--abyss)",
      }}
    >
      <div style={{ width: "100%", maxWidth: 420 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 11, marginBottom: 20, justifyContent: "center" }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 11,
              background: "linear-gradient(140deg, var(--brand), var(--brand-dim))",
              display: "grid",
              placeItems: "center",
              boxShadow: "0 6px 20px rgba(108,114,240,0.4)",
            }}
          >
            <ShieldCheck size={22} color="#fff" />
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 20, letterSpacing: -0.3 }}>Enclave</div>
            <div style={{ fontSize: 11.5, color: "var(--muted)" }}>encrypted communities</div>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function LoginRegister({ cryptoOk }) {
  const store = useStore();
  const [mode, setMode] = useState("login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const strength = useMemo(() => scorePassword(password), [password]);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      if (mode === "register") {
        if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(username))
          throw new Error("Username must be 3–24 chars (letters, numbers, . _ -).");
        if (strength < 2) throw new Error("Please choose a stronger password.");
        await store.register(username.trim(), displayName.trim() || username.trim(), password);
      } else {
        await store.login(username.trim(), password);
      }
    } catch (e) {
      setError(prettyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <Panel>
        <div style={{ display: "flex", gap: 6, marginBottom: 22, background: "var(--abyss)", padding: 4, borderRadius: 11 }}>
          {["login", "register"].map((m) => (
            <button
              key={m}
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              style={{
                flex: 1,
                padding: "9px 0",
                borderRadius: 8,
                fontSize: 13.5,
                fontWeight: 600,
                color: mode === m ? "#fff" : "var(--muted)",
                background: mode === m ? "var(--brand)" : "transparent",
                transition: "background .15s",
              }}
            >
              {m === "login" ? "Sign in" : "Create account"}
            </button>
          ))}
        </div>

        {!cryptoOk && (
          <div style={warnBox}>
            <AlertTriangle size={16} color="var(--ember)" />
            <span>Web Crypto needs HTTPS or localhost. Open the app at http://localhost:5173.</span>
          </div>
        )}

        <div style={{ display: "grid", gap: 15 }}>
          <Field label="Username">
            <input
              style={inputStyle}
              value={username}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="cipher_fox"
              onKeyDown={(e) => e.key === "Enter" && mode === "login" && submit()}
            />
          </Field>

          {mode === "register" && (
            <Field label="Display name" hint="Shown to others. Optional.">
              <input
                style={inputStyle}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Cipher Fox"
              />
            </Field>
          )}

          <Field label="Password">
            <div style={{ position: "relative" }}>
              <input
                style={{ ...inputStyle, paddingRight: 42 }}
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                onKeyDown={(e) => e.key === "Enter" && submit()}
              />
              <button
                onClick={() => setShow((s) => !s)}
                style={{ position: "absolute", right: 8, top: 8, padding: 6, color: "var(--faint)" }}
                title={show ? "Hide" : "Show"}
              >
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </Field>

          {mode === "register" && password && (
            <div>
              <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    style={{
                      flex: 1,
                      height: 4,
                      borderRadius: 3,
                      background: i < strength ? STRENGTH_COLOR[strength] : "var(--line)",
                      transition: "background .2s",
                    }}
                  />
                ))}
              </div>
              <div style={{ fontSize: 11.5, color: STRENGTH_COLOR[strength] }}>
                {STRENGTH[strength]} · stretched with PBKDF2-SHA256 (210k iterations)
              </div>
            </div>
          )}

          {error && (
            <div style={{ ...warnBox, color: "var(--danger)", borderColor: "rgba(240,97,109,0.3)" }}>
              <AlertTriangle size={16} color="var(--danger)" />
              <span>{error}</span>
            </div>
          )}

          <Button full loading={busy} onClick={submit} disabled={!cryptoOk}>
            {mode === "login" ? (
              <>
                <Lock size={16} /> Sign in securely
              </>
            ) : (
              <>
                <KeyRound size={16} /> Create encrypted account
              </>
            )}
          </Button>
        </div>

        <p style={{ fontSize: 11.5, color: "var(--faint)", lineHeight: 1.6, marginTop: 18, marginBottom: 0 }}>
          Your password never leaves this device. It derives your login proof and the key that
          encrypts your private keys. The server only ever stores ciphertext.
        </p>
      </Panel>
    </Shell>
  );
}

function Enroll2FA() {
  const store = useStore();
  const { pendingReg } = store;
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await store.confirmRegistration(code.trim());
    } catch (e) {
      setError(prettyError(e));
      setBusy(false);
    }
  };

  return (
    <Shell>
      <Panel>
        <button
          onClick={store.cancelPending}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--muted)", fontSize: 13, marginBottom: 16 }}
        >
          <ArrowLeft size={15} /> Back
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 6 }}>
          <Smartphone size={19} color="var(--brand-bright)" />
          <h2 style={{ margin: 0, fontSize: 18 }}>Set up two-factor auth</h2>
        </div>
        <p style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.6, marginTop: 4 }}>
          Add this secret to an authenticator app (Google Authenticator, 1Password, Aegis), then
          enter the current 6-digit code to finish.
        </p>

        <Field label="Setup key">
          <div
            className="mono"
            style={{
              ...inputStyle,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              fontSize: 13,
              letterSpacing: 1,
              wordBreak: "break-all",
            }}
          >
            <span>{pendingReg.totp.secret}</span>
            <button
              onClick={() => navigator.clipboard?.writeText(pendingReg.totp.secret)}
              style={{ color: "var(--brand-bright)", fontSize: 11, flexShrink: 0 }}
            >
              copy
            </button>
          </div>
        </Field>

        <div style={{ margin: "14px 0" }}>
          <LiveCode secret={pendingReg.totp.secret} />
        </div>

        <Field label="Enter 6-digit code">
          <input
            className="mono"
            style={{ ...inputStyle, fontSize: 22, letterSpacing: 8, textAlign: "center" }}
            value={code}
            inputMode="numeric"
            maxLength={6}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            placeholder="000000"
            onKeyDown={(e) => e.key === "Enter" && code.length === 6 && confirm()}
          />
        </Field>

        {error && (
          <div style={{ ...warnBox, color: "var(--danger)", marginTop: 14 }}>
            <AlertTriangle size={16} color="var(--danger)" />
            <span>{error}</span>
          </div>
        )}

        <Button full loading={busy} disabled={code.length !== 6} onClick={confirm} style={{ marginTop: 16 }}>
          <Check size={16} /> Verify & enter Enclave
        </Button>
      </Panel>
    </Shell>
  );
}

function Login2FA() {
  const store = useStore();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await store.completeLogin(code.trim());
    } catch (e) {
      setError(prettyError(e));
      setBusy(false);
    }
  };

  return (
    <Shell>
      <Panel>
        <button
          onClick={store.cancelPending}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--muted)", fontSize: 13, marginBottom: 16 }}
        >
          <ArrowLeft size={15} /> Back
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 4 }}>
          <Smartphone size={19} color="var(--brand-bright)" />
          <h2 style={{ margin: 0, fontSize: 18 }}>Two-factor code</h2>
        </div>
        <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 4, marginBottom: 16 }}>
          Enter the current code from your authenticator app.
        </p>
        <input
          className="mono"
          style={{ ...inputStyle, fontSize: 22, letterSpacing: 8, textAlign: "center" }}
          value={code}
          inputMode="numeric"
          maxLength={6}
          autoFocus
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          placeholder="000000"
          onKeyDown={(e) => e.key === "Enter" && code.length === 6 && submit()}
        />
        {error && (
          <div style={{ ...warnBox, color: "var(--danger)", marginTop: 14 }}>
            <AlertTriangle size={16} color="var(--danger)" />
            <span>{error}</span>
          </div>
        )}
        <Button full loading={busy} disabled={code.length !== 6} onClick={submit} style={{ marginTop: 16 }}>
          <Lock size={16} /> Verify
        </Button>
      </Panel>
    </Shell>
  );
}

function Unlock() {
  const store = useStore();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await store.unlock(password);
    } catch (e) {
      setError(e.status === 401 ? "Session expired — sign in again." : "Incorrect password.");
      setBusy(false);
    }
  };

  return (
    <Shell>
      <Panel>
        <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 4 }}>
          <FpIcon size={19} color="var(--enc)" />
          <h2 style={{ margin: 0, fontSize: 18 }}>Unlock your vault</h2>
        </div>
        <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 4, marginBottom: 8 }}>
          Welcome back. Enter your password to decrypt your private keys. They're never stored
          unlocked.
        </p>
        <div style={{ marginBottom: 14 }}>
          <Pill>
            <Lock size={12} /> keys sealed with AES-256-GCM
          </Pill>
        </div>
        <input
          style={inputStyle}
          type="password"
          value={password}
          autoFocus
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Your password"
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
        {error && (
          <div style={{ ...warnBox, color: "var(--danger)", marginTop: 14 }}>
            <AlertTriangle size={16} color="var(--danger)" />
            <span>{error}</span>
          </div>
        )}
        <Button full loading={busy} disabled={!password} onClick={submit} style={{ marginTop: 16 }}>
          <KeyRound size={16} /> Unlock
        </Button>
        <button
          onClick={store.logout}
          style={{ display: "block", margin: "16px auto 0", color: "var(--faint)", fontSize: 12.5 }}
        >
          Sign in as someone else
        </button>
      </Panel>
    </Shell>
  );
}

const warnBox = {
  display: "flex",
  alignItems: "center",
  gap: 9,
  padding: "10px 12px",
  borderRadius: 10,
  background: "var(--abyss)",
  border: "1px solid var(--line)",
  fontSize: 12.5,
  color: "var(--muted)",
  lineHeight: 1.5,
};

function prettyError(e) {
  const map = {
    invalid_credentials: "Wrong username or password.",
    invalid_code: "That code isn't right. Try the current one.",
    username_taken: "That username is already taken.",
    invalid_username: "Username must be 3–24 chars (letters, numbers, . _ -).",
    mfa_incomplete: "Two-factor step not completed.",
    session_expired: "Session expired — please sign in again.",
  };
  return map[e.code] || e.message || "Something went wrong.";
}
