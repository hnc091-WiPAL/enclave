import { useEffect } from "react";
import { Loader2, X } from "lucide-react";

const AVATAR_COLORS = [
  ["#6c72f0", "#4c52c8"],
  ["#34d399", "#1f8f6a"],
  ["#f5a524", "#c67f10"],
  ["#f0616d", "#c23e4c"],
  ["#22b8cf", "#0f7d92"],
  ["#a78bfa", "#7c5cf0"],
  ["#f472b6", "#c14b8a"],
];

export function colorFor(id = "") {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function initials(name = "?") {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || name[0]?.toUpperCase() || "?";
}

export function Avatar({ id, name, size = 38, online, ring }) {
  const [a, b] = colorFor(id || name);
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <div
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.32,
          background: `linear-gradient(140deg, ${a}, ${b})`,
          display: "grid",
          placeItems: "center",
          color: "#fff",
          fontWeight: 700,
          fontSize: size * 0.4,
          boxShadow: ring ? `0 0 0 2px var(--base), 0 0 0 3.5px ${a}` : "none",
        }}
      >
        {initials(name)}
      </div>
      {online !== undefined && (
        <span
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            width: size * 0.32,
            height: size * 0.32,
            borderRadius: "50%",
            background: online ? "var(--enc)" : "var(--faint)",
            border: "2.5px solid var(--base)",
          }}
        />
      )}
    </div>
  );
}

export function Spinner({ size = 18, color = "currentColor" }) {
  return <Loader2 size={size} color={color} className="ec-spin" />;
}

export function Button({ children, variant = "primary", full, disabled, loading, style, ...rest }) {
  const variants = {
    primary: { background: "var(--brand)", color: "#fff" },
    ghost: { background: "var(--raised-2)", color: "var(--text)" },
    danger: { background: "rgba(240,97,109,0.12)", color: "var(--danger)" },
    enc: { background: "rgba(52,211,153,0.14)", color: "var(--enc)" },
  };
  return (
    <button
      disabled={disabled || loading}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        width: full ? "100%" : undefined,
        padding: "11px 16px",
        borderRadius: 10,
        fontSize: 14,
        fontWeight: 600,
        opacity: disabled || loading ? 0.6 : 1,
        transition: "filter .15s, opacity .15s",
        ...variants[variant],
        ...style,
      }}
      onMouseEnter={(e) => (e.currentTarget.style.filter = "brightness(1.08)")}
      onMouseLeave={(e) => (e.currentTarget.style.filter = "none")}
      {...rest}
    >
      {loading && <Spinner size={16} />}
      {children}
    </button>
  );
}

export function IconButton({ children, active, title, style, ...rest }) {
  return (
    <button
      title={title}
      style={{
        display: "grid",
        placeItems: "center",
        width: 34,
        height: 34,
        borderRadius: 8,
        color: active ? "var(--text)" : "var(--muted)",
        background: active ? "var(--raised-2)" : "transparent",
        transition: "background .15s, color .15s",
        ...style,
      }}
      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--raised-2)")}
      onMouseLeave={(e) => (e.currentTarget.style.background = active ? "var(--raised-2)" : "transparent")}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label style={{ display: "block" }}>
      {label && (
        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", marginBottom: 6, letterSpacing: 0.3 }}>
          {label}
        </div>
      )}
      {children}
      {hint && <div style={{ fontSize: 12, color: "var(--faint)", marginTop: 6 }}>{hint}</div>}
    </label>
  );
}

export const inputStyle = {
  width: "100%",
  padding: "11px 13px",
  borderRadius: 10,
  background: "var(--abyss)",
  border: "1px solid var(--line)",
  color: "var(--text)",
  fontSize: 14,
  outline: "none",
};

export function Modal({ title, onClose, children, width = 460, icon }) {
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose?.();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div
      onMouseDown={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(4,6,10,0.66)",
        backdropFilter: "blur(4px)",
        display: "grid",
        placeItems: "center",
        zIndex: 100,
        padding: 16,
      }}
    >
      <div
        className="ec-scale"
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: width,
          maxHeight: "88vh",
          overflow: "auto",
          background: "var(--raised)",
          border: "1px solid var(--line)",
          borderRadius: 16,
          boxShadow: "0 24px 70px rgba(0,0,0,0.5)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "16px 18px",
            borderBottom: "1px solid var(--line-soft)",
          }}
        >
          {icon}
          <div style={{ fontWeight: 700, fontSize: 16, flex: 1 }}>{title}</div>
          <IconButton onClick={onClose} title="Close">
            <X size={18} />
          </IconButton>
        </div>
        <div style={{ padding: 18 }}>{children}</div>
      </div>
    </div>
  );
}

export function Fingerprint({ value, color = "var(--enc)" }) {
  const groups = (value.match(/.{1,4}/g) || []).slice(0, 16);
  return (
    <div
      className="mono"
      style={{
        fontSize: 12.5,
        lineHeight: 1.7,
        letterSpacing: 1,
        color,
        wordBreak: "break-all",
      }}
    >
      {groups.join(" ").toUpperCase()}
    </div>
  );
}

export function Pill({ children, color = "var(--enc)", bg }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "3px 8px",
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 600,
        color,
        background: bg || "rgba(52,211,153,0.12)",
      }}
    >
      {children}
    </span>
  );
}
