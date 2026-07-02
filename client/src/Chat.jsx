import { useEffect, useMemo, useRef, useState } from "react";
import {
  Hash, AtSign, Lock, ShieldCheck, Shield, Eye, EyeOff, Send, Plus, Users,
  Search, KeyRound, Fingerprint as FpIcon, Check, CheckCheck, Flame, LogOut,
  Copy, Info, RefreshCw, Volume2, AlertTriangle, ArrowLeft, MessageSquare,
  Wifi, WifiOff, Timer, UserPlus, ChevronDown, Zap, X,
} from "lucide-react";
import { useStore } from "./store.jsx";
import {
  Avatar, IconButton, Button, Modal, Field, inputStyle, Fingerprint, Pill, Spinner, colorFor,
} from "./ui.jsx";
import { envelopeCiphertext } from "./crypto.js";

const fmtTime = (ts) =>
  new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const TTL_OPTIONS = [
  { ms: 0, label: "Off" },
  { ms: 15000, label: "15s" },
  { ms: 60000, label: "1m" },
  { ms: 300000, label: "5m" },
];

export default function Chat() {
  const store = useStore();
  const { spaces, channelMeta, me } = store;
  const [railView, setRailView] = useState("dms"); // 'dms' | serverId
  const [showMembers, setShowMembers] = useState(true);
  const [showCipher, setShowCipher] = useState(false);
  const [modal, setModal] = useState(null); // 'about'|'security'|'newServer'|'newDm'|'newChannel'|member id
  const [mobilePane, setMobilePane] = useState("channels"); // channels|chat|members
  const isMobile = useIsMobile();

  // Sync rail highlight with the active channel.
  useEffect(() => {
    const ch = channelMeta?.channel;
    if (!ch) return;
    setRailView(ch.kind === "dm" ? "dms" : ch.serverId || "dms");
    if (isMobile) setMobilePane("chat");
  }, [channelMeta?.channel?.id]); // eslint-disable-line

  const activeServer = spaces.servers.find((s) => s.id === railView);

  return (
    <div style={{ display: "flex", height: "100%", background: "var(--base)", overflow: "hidden" }}>
      {(!isMobile || mobilePane === "channels") && (
        <ServerRail
          railView={railView}
          onDms={() => {
            setRailView("dms");
            const d = spaces.dms[0];
            if (d) store.openChannel(d);
          }}
          onServer={(s) => {
            setRailView(s.id);
            const c = s.channels.find((x) => x.kind === "text");
            if (c) store.openChannel(c);
          }}
          onAdd={() => setModal("newServer")}
        />
      )}

      {(!isMobile || mobilePane === "channels") && (
        <Sidebar
          railView={railView}
          activeServer={activeServer}
          onOpenAbout={() => setModal("about")}
          onNewDm={() => setModal("newDm")}
          onNewChannel={() => setModal("newChannel")}
          onLogout={store.logout}
        />
      )}

      {(!isMobile || mobilePane === "chat") && (
        <ChatColumn
          showCipher={showCipher}
          setShowCipher={setShowCipher}
          showMembers={showMembers}
          toggleMembers={() => setShowMembers((v) => !v)}
          onSecurity={() => setModal("security")}
          onAbout={() => setModal("about")}
          isMobile={isMobile}
          onBack={() => setMobilePane("channels")}
          onMobileMembers={() => setMobilePane("members")}
        />
      )}

      {!isMobile && showMembers && channelMeta && channelMeta.channel.kind !== "dm" && (
        <MemberList onMember={(id) => setModal("member:" + id)} />
      )}
      {isMobile && mobilePane === "members" && (
        <MemberList onMember={(id) => setModal("member:" + id)} onBack={() => setMobilePane("chat")} mobile />
      )}

      {isMobile && <MobileNav pane={mobilePane} setPane={setMobilePane} hasMembers={channelMeta?.channel?.kind !== "dm"} />}

      {modal === "about" && <AboutModal onClose={() => setModal(null)} />}
      {modal === "security" && (
        <SecurityModal onClose={() => setModal(null)} showCipher={showCipher} setShowCipher={setShowCipher} />
      )}
      {modal === "newServer" && <NewServerModal onClose={() => setModal(null)} />}
      {modal === "newDm" && <NewDmModal onClose={() => setModal(null)} />}
      {modal === "newChannel" && activeServer && (
        <NewChannelModal server={activeServer} onClose={() => setModal(null)} />
      )}
      {typeof modal === "string" && modal.startsWith("member:") && (
        <MemberModal memberId={modal.slice(7)} onClose={() => setModal(null)} />
      )}

      <BannerHost />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function ServerRail({ railView, onDms, onServer, onAdd }) {
  const { spaces, me } = useStore();
  return (
    <div
      style={{
        width: 72,
        background: "var(--abyss)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "12px 0",
        gap: 8,
        flexShrink: 0,
      }}
    >
      <RailButton active={railView === "dms"} onClick={onDms} label="Direct messages">
        <MessageSquare size={21} />
      </RailButton>
      <div style={{ width: 32, height: 2, background: "var(--line)", borderRadius: 2, margin: "2px 0" }} />
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8, overflowY: "auto", width: "100%", alignItems: "center" }}>
        {spaces.servers.map((s) => (
          <RailButton key={s.id} active={railView === s.id} onClick={() => onServer(s)} label={s.name} emoji={s.icon} />
        ))}
        <RailButton onClick={onAdd} label="Add a server" plus>
          <Plus size={20} />
        </RailButton>
      </div>
      <div style={{ marginTop: "auto" }}>
        <Avatar id={me?.id} name={me?.displayName} size={38} online />
      </div>
    </div>
  );
}

function RailButton({ children, emoji, active, onClick, label, plus }) {
  const [hover, setHover] = useState(false);
  return (
    <div style={{ position: "relative", width: "100%", display: "grid", placeItems: "center" }}>
      <span
        style={{
          position: "absolute",
          left: 0,
          width: 4,
          borderRadius: "0 4px 4px 0",
          background: "#fff",
          height: active ? 30 : hover ? 16 : 0,
          transition: "height .18s",
        }}
      />
      <button
        onClick={onClick}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        title={label}
        style={{
          width: 46,
          height: 46,
          borderRadius: active ? 15 : 23,
          display: "grid",
          placeItems: "center",
          fontSize: emoji ? 22 : undefined,
          color: plus && !active ? "var(--enc)" : "#fff",
          background: active
            ? "var(--brand)"
            : plus
            ? "rgba(52,211,153,0.12)"
            : "var(--raised-2)",
          transition: "border-radius .18s, background .18s",
        }}
      >
        {emoji || children}
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Sidebar({ railView, activeServer, onOpenAbout, onNewDm, onNewChannel, onLogout }) {
  const store = useStore();
  const { spaces, activeId, unread, presence, me } = store;
  const isDms = railView === "dms" || !activeServer;

  return (
    <div
      style={{
        width: 248,
        background: "var(--base)",
        borderRight: "1px solid var(--line-soft)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
      }}
    >
      <div
        style={{
          height: 52,
          display: "flex",
          alignItems: "center",
          padding: "0 16px",
          borderBottom: "1px solid var(--line-soft)",
          fontWeight: 700,
          fontSize: 15,
          gap: 8,
        }}
      >
        {isDms ? (
          <>
            <MessageSquare size={17} color="var(--muted)" /> Direct Messages
          </>
        ) : (
          <>
            <span style={{ fontSize: 17 }}>{activeServer.icon}</span>
            <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {activeServer.name}
            </span>
          </>
        )}
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "10px 8px" }}>
        {isDms ? (
          <>
            <SectionHeader label="Direct Messages" action={<Plus size={15} />} onAction={onNewDm} />
            {spaces.dms.length === 0 && (
              <EmptyHint text="No conversations yet. Start an encrypted DM." />
            )}
            {spaces.dms.map((d) => (
              <ChannelRow
                key={d.id}
                active={activeId === d.id}
                onClick={() => store.openChannel(d)}
                unread={unread[d.id]}
                icon={<Avatar id={d.peer?.id} name={d.peer?.displayName} size={26} online={presence.has(d.peer?.id)} />}
                label={d.peer?.displayName || d.peer?.username || "unknown"}
                dm
              />
            ))}
          </>
        ) : (
          <>
            {groupChannels(activeServer.channels).map(([kind, list]) => (
              <div key={kind} style={{ marginBottom: 10 }}>
                <SectionHeader
                  label={kind === "voice" ? "Voice Channels" : "Text Channels"}
                  action={<Plus size={15} />}
                  onAction={onNewChannel}
                />
                {list.map((c) => (
                  <ChannelRow
                    key={c.id}
                    active={activeId === c.id}
                    onClick={() => c.kind !== "voice" && store.openChannel(c)}
                    unread={unread[c.id]}
                    icon={c.kind === "voice" ? <Volume2 size={17} /> : <Hash size={17} />}
                    label={c.name}
                    muted={c.kind === "voice"}
                    trailing={c.kind === "voice" ? <span style={{ fontSize: 10, color: "var(--faint)" }}>soon</span> : null}
                  />
                ))}
              </div>
            ))}
          </>
        )}
      </div>

      <button
        onClick={onOpenAbout}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 14px",
          margin: "0 8px 6px",
          borderRadius: 9,
          fontSize: 12.5,
          color: "var(--enc)",
          background: "rgba(52,211,153,0.08)",
        }}
      >
        <ShieldCheck size={15} /> How the encryption works
      </button>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 9,
          padding: "9px 12px",
          borderTop: "1px solid var(--line-soft)",
          background: "var(--abyss)",
        }}
      >
        <Avatar id={me?.id} name={me?.displayName} size={32} online />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {me?.displayName}
          </div>
          <div className="mono" style={{ fontSize: 10, color: "var(--enc)", overflow: "hidden", textOverflow: "ellipsis" }}>
            {me?.fingerprint?.slice(0, 12)}…
          </div>
        </div>
        <IconButton title="Sign out" onClick={onLogout}>
          <LogOut size={16} />
        </IconButton>
      </div>
    </div>
  );
}

function SectionHeader({ label, action, onAction }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "6px 8px 4px",
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: 0.6,
        textTransform: "uppercase",
        color: "var(--faint)",
      }}
    >
      <span>{label}</span>
      {action && (
        <button onClick={onAction} style={{ color: "var(--faint)", display: "grid", placeItems: "center" }} title="Add">
          {action}
        </button>
      )}
    </div>
  );
}

function ChannelRow({ active, onClick, icon, label, unread, trailing, muted, dm }) {
  const [hover, setHover] = useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 9,
        width: "100%",
        padding: dm ? "6px 8px" : "7px 9px",
        borderRadius: 8,
        marginBottom: 1,
        color: active ? "var(--text)" : muted ? "var(--faint)" : "var(--muted)",
        background: active ? "var(--raised-2)" : hover ? "var(--raised)" : "transparent",
        transition: "background .12s, color .12s",
      }}
    >
      <span style={{ display: "grid", placeItems: "center", color: active ? "var(--brand-bright)" : "inherit" }}>
        {icon}
      </span>
      <span style={{ flex: 1, textAlign: "left", fontSize: 14, fontWeight: active ? 600 : 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {label}
      </span>
      {unread > 0 && (
        <span
          style={{
            background: "var(--danger)",
            color: "#fff",
            fontSize: 10,
            fontWeight: 700,
            minWidth: 18,
            height: 18,
            borderRadius: 9,
            display: "grid",
            placeItems: "center",
            padding: "0 5px",
          }}
        >
          {unread}
        </span>
      )}
      {trailing}
    </button>
  );
}

function EmptyHint({ text }) {
  return <div style={{ padding: "10px 10px", fontSize: 12.5, color: "var(--faint)", lineHeight: 1.5 }}>{text}</div>;
}

/* -------------------------------------------------------------------------- */

function ChatColumn({ showCipher, setShowCipher, showMembers, toggleMembers, onSecurity, onAbout, isMobile, onBack, onMobileMembers }) {
  const store = useStore();
  const { channelMeta, messages, socketUp } = store;
  const scroller = useRef(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, channelMeta?.channel?.id]);

  if (!channelMeta) {
    return (
      <div style={{ flex: 1, display: "grid", placeItems: "center", color: "var(--faint)", background: "var(--base)" }}>
        <div style={{ textAlign: "center" }}>
          <Lock size={40} color="var(--line)" />
          <div style={{ marginTop: 12, fontSize: 14 }}>Select a conversation to start</div>
        </div>
      </div>
    );
  }

  const { channel } = channelMeta;
  const isDm = channel.kind === "dm";
  const title = isDm ? channel.peer?.displayName || channel.peer?.username : channel.name;
  const visible = messages.filter((m) => !m.expiresAt || m.expiresAt > now);

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", background: "var(--base)", minWidth: 0 }}>
      {/* header */}
      <div
        style={{
          height: 52,
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "0 14px",
          borderBottom: "1px solid var(--line-soft)",
          flexShrink: 0,
        }}
      >
        {isMobile && (
          <IconButton onClick={onBack} title="Back">
            <ArrowLeft size={19} />
          </IconButton>
        )}
        <span style={{ color: "var(--faint)", display: "grid", placeItems: "center" }}>
          {isDm ? <AtSign size={19} /> : <Hash size={19} />}
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {title}
          </div>
          {channel.topic && !isMobile && (
            <div style={{ fontSize: 11.5, color: "var(--faint)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 360 }}>
              {channel.topic}
            </div>
          )}
        </div>

        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
          <div title="Messages are end-to-end encrypted" style={{ marginRight: 4 }}>
            <Pill>
              <Lock size={12} /> AES-256-GCM
            </Pill>
          </div>
          <IconButton active={showCipher} onClick={() => setShowCipher((v) => !v)} title="Reveal ciphertext inline">
            {showCipher ? <Eye size={18} /> : <EyeOff size={18} />}
          </IconButton>
          {!isDm && (
            <IconButton onClick={store.rotateKey} title="Rotate channel key">
              <RefreshCw size={17} />
            </IconButton>
          )}
          <IconButton onClick={onSecurity} title="Security details">
            <Shield size={18} />
          </IconButton>
          {!isDm &&
            (isMobile ? (
              <IconButton onClick={onMobileMembers} title="Members">
                <Users size={18} />
              </IconButton>
            ) : (
              <IconButton active={showMembers} onClick={toggleMembers} title="Toggle members">
                <Users size={18} />
              </IconButton>
            ))}
          <span title={socketUp ? "Realtime connected" : "Reconnecting…"} style={{ display: "grid", placeItems: "center", padding: 6 }}>
            {socketUp ? <Wifi size={16} color="var(--enc)" /> : <WifiOff size={16} color="var(--ember)" />}
          </span>
        </div>
      </div>

      {/* messages */}
      <div ref={scroller} style={{ flex: 1, overflowY: "auto", padding: "16px 4px 8px" }}>
        <ChannelIntro channel={channel} />
        {visible.map((m, i) => {
          const prev = visible[i - 1];
          const grouped =
            prev && prev.senderId === m.senderId && m.createdAt - prev.createdAt < 5 * 60 * 1000 && !prev.error;
          return (
            <MessageRow key={m.id} m={m} grouped={grouped} showCipher={showCipher} now={now} />
          );
        })}
        <TypingRow />
      </div>

      <Composer />
    </div>
  );
}

function ChannelIntro({ channel }) {
  const isDm = channel.kind === "dm";
  return (
    <div style={{ padding: "18px 16px 14px" }}>
      <div
        style={{
          width: 56,
          height: 56,
          borderRadius: 18,
          background: "var(--raised-2)",
          display: "grid",
          placeItems: "center",
          marginBottom: 12,
        }}
      >
        {isDm ? <AtSign size={26} color="var(--brand-bright)" /> : <Hash size={26} color="var(--brand-bright)" />}
      </div>
      <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: -0.3 }}>
        {isDm ? channel.peer?.displayName : "#" + channel.name}
      </div>
      <div style={{ fontSize: 13.5, color: "var(--muted)", marginTop: 4, maxWidth: 520, lineHeight: 1.55 }}>
        {isDm ? (
          <>
            This is the start of your encrypted conversation. Messages are sealed with a key only
            you two can derive (ECDH P-256).
          </>
        ) : (
          <>{channel.topic || "The beginning of the channel."} Every message here is end-to-end encrypted under a shared channel key.</>
        )}
      </div>
      <div style={{ marginTop: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
        <Pill>
          <Lock size={12} /> end-to-end encrypted
        </Pill>
        <Pill color="var(--muted)" bg="var(--raised-2)">
          <KeyRound size={12} /> key epoch {channel.keyEpoch || 1}
        </Pill>
      </div>
    </div>
  );
}

function MessageRow({ m, grouped, showCipher, now }) {
  const store = useStore();
  const { channelMeta, me } = store;
  const [hoverReveal, setHoverReveal] = useState(false);
  const member =
    channelMeta.channel.kind === "dm"
      ? m.senderId === me.id
        ? me
        : channelMeta.channel.peer
      : (channelMeta.members || []).find((x) => x.id === m.senderId) || { displayName: "unknown", id: m.senderId };
  const name = member.displayName || member.username || "unknown";

  const remaining = m.expiresAt ? Math.max(0, Math.ceil((m.expiresAt - now) / 1000)) : null;
  const revealed = showCipher || hoverReveal;

  return (
    <div
      onMouseEnter={() => setHoverReveal(false)}
      style={{
        display: "flex",
        gap: 12,
        padding: grouped ? "1px 16px 1px" : "7px 16px 2px",
        position: "relative",
      }}
      className="ec-fade"
    >
      <div style={{ width: 40, flexShrink: 0 }}>
        {!grouped && <Avatar id={member.id} name={name} size={40} />}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        {!grouped && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
            <span style={{ fontWeight: 700, fontSize: 14.5, color: colorFor(member.id)[0] }}>{name}</span>
            <span style={{ fontSize: 11, color: "var(--faint)" }}>{fmtTime(m.createdAt)}</span>
            {m.verified && (
              <span title="Signature verified (ECDSA P-256)" style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 10.5, color: "var(--enc)" }}>
                <ShieldCheck size={12} /> verified
              </span>
            )}
            {remaining !== null && (
              <span title="Self-destructing message" style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 10.5, color: "var(--ember)" }}>
                <Flame size={12} /> {remaining}s
              </span>
            )}
          </div>
        )}

        {m.error ? (
          <div style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 13.5, color: "var(--ember)", padding: "3px 0" }}>
            <Lock size={14} /> Waiting for the channel key to decrypt this message…
          </div>
        ) : revealed ? (
          <CipherView m={m} onClose={() => setHoverReveal(false)} />
        ) : (
          <div
            style={{ fontSize: 14.5, lineHeight: 1.5, color: "var(--text)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}
            onMouseEnter={(e) => {
              const btn = e.currentTarget.parentNode.querySelector(".reveal-btn");
              if (btn) btn.style.opacity = "1";
            }}
          >
            {m.text}
          </div>
        )}

        {!m.error && !showCipher && (
          <button
            className="reveal-btn"
            onClick={() => setHoverReveal((v) => !v)}
            style={{
              opacity: 0,
              transition: "opacity .15s",
              marginTop: 3,
              fontSize: 10.5,
              color: "var(--faint)",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            {hoverReveal ? <EyeOff size={11} /> : <Eye size={11} />}
            {hoverReveal ? "hide ciphertext" : "show ciphertext"}
          </button>
        )}
      </div>
    </div>
  );
}

function CipherView({ m }) {
  const ct = envelopeCiphertext(m.ciphertext);
  return (
    <div
      style={{
        border: "1px solid var(--line)",
        borderRadius: 10,
        background: "var(--abyss)",
        padding: "8px 10px",
        marginTop: 2,
        maxWidth: 560,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, color: "var(--enc)", marginBottom: 5 }}>
        <Lock size={11} /> AES-256-GCM ciphertext (what the server stores)
      </div>
      <Row label="iv" value={m.iv} />
      <Row label="ct" value={ct} />
    </div>
  );
}
function Row({ label, value }) {
  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 2 }}>
      <span className="mono" style={{ fontSize: 10.5, color: "var(--faint)", width: 18, flexShrink: 0 }}>
        {label}
      </span>
      <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)", wordBreak: "break-all", lineHeight: 1.5 }}>
        {value}
      </span>
    </div>
  );
}

function TypingRow() {
  const { typing, activeId, channelMeta, me } = useStore();
  const now = Date.now();
  const t = typing[activeId] || {};
  const names = Object.entries(t)
    .filter(([uid, ts]) => uid !== me?.id && now - ts < 4000)
    .map(([uid]) => {
      if (channelMeta?.channel?.kind === "dm") return channelMeta.channel.peer?.displayName;
      return (channelMeta?.members || []).find((m) => m.id === uid)?.displayName || "Someone";
    });
  if (names.length === 0) return <div style={{ height: 22 }} />;
  return (
    <div style={{ height: 22, padding: "0 18px", display: "flex", alignItems: "center", gap: 7, fontSize: 12, color: "var(--muted)" }}>
      <span style={{ display: "flex", gap: 3 }}>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            style={{
              width: 5,
              height: 5,
              borderRadius: "50%",
              background: "var(--muted)",
              animation: `ec-pulse 1s ${i * 0.15}s infinite`,
            }}
          />
        ))}
      </span>
      {names.join(", ")} {names.length === 1 ? "is" : "are"} typing…
    </div>
  );
}

function Composer() {
  const store = useStore();
  const { channelMeta } = store;
  const [text, setText] = useState("");
  const [ttlIdx, setTtlIdx] = useState(0);
  const lastTyping = useRef(0);
  const ref = useRef(null);
  const ttl = TTL_OPTIONS[ttlIdx];
  const isDm = channelMeta?.channel?.kind === "dm";
  const title = isDm ? channelMeta.channel.peer?.displayName : "#" + channelMeta?.channel?.name;

  useEffect(() => {
    setText("");
    ref.current?.focus();
  }, [channelMeta?.channel?.id]);

  const send = () => {
    const v = text.trim();
    if (!v) return;
    store.sendMessage(v, ttl.ms || undefined);
    setText("");
  };

  const onChange = (e) => {
    setText(e.target.value);
    const now = Date.now();
    if (now - lastTyping.current > 1500) {
      lastTyping.current = now;
      store.sendTyping();
    }
  };

  return (
    <div style={{ padding: "0 16px 16px", flexShrink: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 8,
          background: "var(--raised)",
          border: "1px solid var(--line)",
          borderRadius: 12,
          padding: "8px 8px 8px 14px",
        }}
      >
        <button
          onClick={() => setTtlIdx((i) => (i + 1) % TTL_OPTIONS.length)}
          title="Self-destruct timer"
          style={{
            display: "grid",
            placeItems: "center",
            width: 34,
            height: 34,
            borderRadius: 8,
            flexShrink: 0,
            color: ttl.ms ? "var(--ember)" : "var(--faint)",
            background: ttl.ms ? "rgba(245,165,36,0.12)" : "transparent",
          }}
        >
          <Flame size={18} />
        </button>
        <textarea
          ref={ref}
          value={text}
          onChange={onChange}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          rows={1}
          placeholder={`Message ${title || ""} — encrypted before it leaves your device`}
          style={{
            flex: 1,
            resize: "none",
            border: "none",
            outline: "none",
            background: "transparent",
            color: "var(--text)",
            fontSize: 14.5,
            lineHeight: 1.5,
            maxHeight: 140,
            padding: "7px 0",
          }}
          onInput={(e) => {
            e.target.style.height = "auto";
            e.target.style.height = Math.min(e.target.scrollHeight, 140) + "px";
          }}
        />
        {ttl.ms > 0 && (
          <span className="mono" style={{ fontSize: 11, color: "var(--ember)", alignSelf: "center", flexShrink: 0 }}>
            {ttl.label}
          </span>
        )}
        <button
          onClick={send}
          disabled={!text.trim()}
          style={{
            display: "grid",
            placeItems: "center",
            width: 36,
            height: 36,
            borderRadius: 9,
            flexShrink: 0,
            background: text.trim() ? "var(--brand)" : "var(--raised-2)",
            color: text.trim() ? "#fff" : "var(--faint)",
            transition: "background .15s",
          }}
        >
          <Send size={17} />
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function MemberList({ onMember, onBack, mobile }) {
  const { channelMeta, presence, me } = useStore();
  const members = channelMeta?.members || [];
  const online = members.filter((m) => m.id === me?.id || presence.has(m.id));
  const offline = members.filter((m) => m.id !== me?.id && !presence.has(m.id));

  const Group = ({ label, list }) =>
    list.length === 0 ? null : (
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "var(--faint)", padding: "4px 10px" }}>
          {label} — {list.length}
        </div>
        {list.map((m) => (
          <button
            key={m.id}
            onClick={() => onMember(m.id)}
            style={{ display: "flex", alignItems: "center", gap: 9, width: "100%", padding: "6px 10px", borderRadius: 8, color: "var(--muted)" }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "var(--raised)")}
            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
          >
            <Avatar id={m.id} name={m.displayName} size={30} online={m.id === me?.id || presence.has(m.id)} />
            <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {m.displayName} {m.id === me?.id && <span style={{ color: "var(--faint)", fontWeight: 400 }}>(you)</span>}
              </div>
              <div style={{ fontSize: 10.5, color: m.role === "owner" ? "var(--ember)" : "var(--faint)" }}>{m.role}</div>
            </div>
            <FpIcon size={13} color="var(--enc-dim)" />
          </button>
        ))}
      </div>
    );

  return (
    <div style={{ width: mobile ? "100%" : 236, background: "var(--base)", borderLeft: "1px solid var(--line-soft)", flexShrink: 0, overflowY: "auto", padding: "12px 8px" }}>
      {mobile && (
        <button onClick={onBack} style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--muted)", fontSize: 13, padding: "4px 10px 12px" }}>
          <ArrowLeft size={16} /> Back to chat
        </button>
      )}
      <Group label="Online" list={online} />
      <Group label="Offline" list={offline} />
    </div>
  );
}

/* ---- modals -------------------------------------------------------------- */

function AboutModal({ onClose }) {
  const rows = [
    ["Messages", "AES-256-GCM", "Encrypted on your device with a fresh 96-bit IV each time. The server only ever stores ciphertext.", <Lock size={16} key="a" />],
    ["Direct messages", "ECDH P-256", "You and your correspondent derive a shared key from your key pairs. No one else — not even the server — can compute it.", <KeyRound size={16} key="b" />],
    ["Channels", "Wrapped keys", "A random channel key is wrapped to each member's public key (ephemeral ECDH). Rotate it any time; old messages stay readable, new ones use the new key.", <RefreshCw size={16} key="c" />],
    ["Sender identity", "ECDSA P-256", "Every message is signed. Recipients verify it against the sender's published key — that's the “verified” badge.", <ShieldCheck size={16} key="d" />],
    ["Passwords", "PBKDF2-SHA256", "210k iterations, salted. Your password never leaves the device; it derives a login proof and your vault key separately.", <FpIcon size={16} key="e" />],
    ["Two-factor", "RFC 6238 TOTP", "Standard time-based codes, verified server-side. Works with any authenticator app.", <Timer size={16} key="f" />],
  ];
  return (
    <Modal title="How Enclave protects your messages" onClose={onClose} width={560} icon={<ShieldCheck size={20} color="var(--enc)" />}>
      <div style={{ display: "grid", gap: 12 }}>
        {rows.map(([t, tag, d, icon]) => (
          <div key={t} style={{ display: "flex", gap: 12, padding: 12, background: "var(--abyss)", border: "1px solid var(--line-soft)", borderRadius: 12 }}>
            <div style={{ width: 34, height: 34, borderRadius: 9, background: "rgba(52,211,153,0.1)", color: "var(--enc)", display: "grid", placeItems: "center", flexShrink: 0 }}>
              {icon}
            </div>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>{t}</span>
                <span className="mono" style={{ fontSize: 10.5, color: "var(--enc)", background: "rgba(52,211,153,0.1)", padding: "2px 6px", borderRadius: 5 }}>
                  {tag}
                </span>
              </div>
              <div style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.55, marginTop: 3 }}>{d}</div>
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 10, padding: 12, marginTop: 14, borderRadius: 12, background: "rgba(245,165,36,0.07)", border: "1px solid rgba(245,165,36,0.25)" }}>
        <AlertTriangle size={17} color="var(--ember)" style={{ flexShrink: 0, marginTop: 1 }} />
        <div style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.55 }}>
          This is a reference implementation. The cryptography is real, but before trusting it with
          anything sensitive you'd want a security audit, out-of-band fingerprint verification, a
          forward-secure message ratchet, and hardened key storage. See the README for the full
          threat model.
        </div>
      </div>
    </Modal>
  );
}

function SecurityModal({ onClose, showCipher, setShowCipher }) {
  const store = useStore();
  const { me, channelMeta } = store;
  const channel = channelMeta?.channel;
  const isChannel = channel && channel.kind !== "dm";
  return (
    <Modal title="Security" onClose={onClose} width={500} icon={<Shield size={20} color="var(--brand-bright)" />}>
      <SecBlock title="Your device identity" tag="ECDH + ECDSA P-256">
        <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>
          Share this fingerprint out-of-band so contacts can confirm they're really talking to you.
        </div>
        <Fingerprint value={me?.fingerprint || ""} />
        <button
          onClick={() => navigator.clipboard?.writeText(me?.fingerprint || "")}
          style={{ marginTop: 8, fontSize: 11.5, color: "var(--brand-bright)", display: "inline-flex", gap: 5, alignItems: "center" }}
        >
          <Copy size={12} /> Copy fingerprint
        </button>
      </SecBlock>

      {channel && (
        <SecBlock
          title={isChannel ? "Channel key" : "Conversation key"}
          tag={isChannel ? `epoch ${channel.keyEpoch || 1}` : "derived per-pair"}
        >
          <div style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.55 }}>
            {isChannel ? (
              <>
                Messages in <b>#{channel.name}</b> are encrypted under a shared key wrapped to each
                member. Rotating generates a new key and re-wraps it to everyone.
              </>
            ) : (
              <>
                This conversation's key is derived directly from your and{" "}
                <b>{channel.peer?.displayName}</b>'s key pairs (ECDH). It is never transmitted.
              </>
            )}
          </div>
          {isChannel && (
            <Button variant="enc" onClick={() => { store.rotateKey(); }} style={{ marginTop: 10 }}>
              <RefreshCw size={15} /> Rotate channel key
            </Button>
          )}
        </SecBlock>
      )}

      <SecBlock title="Display" tag="local only">
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
          <input type="checkbox" checked={showCipher} onChange={(e) => setShowCipher(e.target.checked)} />
          <span style={{ fontSize: 13 }}>Show raw ciphertext inline for every message</span>
        </label>
      </SecBlock>

      <SecBlock title="Account protection" tag="active">
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <StatusLine ok label="Password stretched with PBKDF2-SHA256 (210k iterations)" />
          <StatusLine ok label="Private keys sealed with AES-256-GCM in your vault" />
          <StatusLine ok label="Two-factor authentication enabled (RFC 6238 TOTP)" />
        </div>
      </SecBlock>
    </Modal>
  );
}

function SecBlock({ title, tag, children }) {
  return (
    <div style={{ padding: 14, background: "var(--abyss)", border: "1px solid var(--line-soft)", borderRadius: 12, marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <span style={{ fontWeight: 700, fontSize: 14 }}>{title}</span>
        <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)", background: "var(--raised-2)", padding: "2px 7px", borderRadius: 5 }}>
          {tag}
        </span>
      </div>
      {children}
    </div>
  );
}

function StatusLine({ ok, label }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--muted)" }}>
      <span style={{ width: 18, height: 18, borderRadius: "50%", background: "rgba(52,211,153,0.15)", color: "var(--enc)", display: "grid", placeItems: "center", flexShrink: 0 }}>
        <Check size={12} />
      </span>
      {label}
    </div>
  );
}

function MemberModal({ memberId, onClose }) {
  const { channelMeta, me, presence } = useStore();
  const m =
    memberId === me?.id
      ? me
      : (channelMeta?.members || []).find((x) => x.id === memberId) ||
        (channelMeta?.channel?.peer?.id === memberId ? channelMeta.channel.peer : null);
  if (!m) return null;
  return (
    <Modal title="" onClose={onClose} width={400}>
      <div style={{ textAlign: "center", marginTop: -4 }}>
        <div style={{ display: "grid", placeItems: "center", marginBottom: 10 }}>
          <Avatar id={m.id} name={m.displayName} size={72} online={m.id === me?.id || presence.has(m.id)} />
        </div>
        <div style={{ fontSize: 19, fontWeight: 800 }}>{m.displayName}</div>
        <div style={{ fontSize: 13, color: "var(--muted)" }}>@{m.username}</div>
      </div>
      <div style={{ marginTop: 16, padding: 14, background: "var(--abyss)", border: "1px solid var(--line-soft)", borderRadius: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--enc)", marginBottom: 8, fontWeight: 600 }}>
          <FpIcon size={13} /> Safety number — verify out of band
        </div>
        <Fingerprint value={m.fingerprint || ""} />
      </div>
    </Modal>
  );
}

function NewServerModal({ onClose }) {
  const store = useStore();
  const [tab, setTab] = useState("create");
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("🔒");
  const [invite, setInvite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      if (tab === "create") {
        if (!name.trim()) throw new Error("Give your server a name.");
        await store.createServer(name.trim(), icon);
      } else {
        await store.joinServer(invite.trim());
      }
      onClose();
    } catch (e) {
      setError(e.code === "invalid_invite" ? "No server with that invite code." : e.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Add a server" onClose={onClose} icon={<Plus size={20} color="var(--brand-bright)" />}>
      <div style={{ display: "flex", gap: 6, marginBottom: 18, background: "var(--abyss)", padding: 4, borderRadius: 10 }}>
        {[["create", "Create"], ["join", "Join by invite"]].map(([k, l]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            style={{ flex: 1, padding: "8px 0", borderRadius: 7, fontSize: 13, fontWeight: 600, color: tab === k ? "#fff" : "var(--muted)", background: tab === k ? "var(--brand)" : "transparent" }}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === "create" ? (
        <div style={{ display: "grid", gap: 14 }}>
          <Field label="Icon">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {["🔒", "🛡️", "🌲", "⚡", "🕶️", "🧩", "🔑", "📡"].map((e) => (
                <button
                  key={e}
                  onClick={() => setIcon(e)}
                  style={{ width: 40, height: 40, borderRadius: 10, fontSize: 20, background: icon === e ? "var(--brand)" : "var(--raised-2)" }}
                >
                  {e}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Server name">
            <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="Cipher Club" onKeyDown={(e) => e.key === "Enter" && go()} />
          </Field>
        </div>
      ) : (
        <Field label="Invite code" hint="Try the demo servers: aegis or redwood">
          <input style={inputStyle} value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="aegis" onKeyDown={(e) => e.key === "Enter" && go()} />
        </Field>
      )}
      {error && <div style={{ color: "var(--danger)", fontSize: 12.5, marginTop: 12 }}>{error}</div>}
      <Button full loading={busy} onClick={go} style={{ marginTop: 18 }}>
        {tab === "create" ? "Create server" : "Join server"}
      </Button>
    </Modal>
  );
}

function NewChannelModal({ server, onClose }) {
  const store = useStore();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await store.createChannel(server.id, name.trim().toLowerCase().replace(/\s+/g, "-"), "text");
      onClose();
    } catch {
      setBusy(false);
    }
  };
  return (
    <Modal title={`New channel in ${server.name}`} onClose={onClose} icon={<Hash size={20} color="var(--brand-bright)" />}>
      <Field label="Channel name">
        <div style={{ position: "relative" }}>
          <Hash size={16} color="var(--faint)" style={{ position: "absolute", left: 12, top: 13 }} />
          <input style={{ ...inputStyle, paddingLeft: 34 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="new-channel" autoFocus onKeyDown={(e) => e.key === "Enter" && go()} />
        </div>
      </Field>
      <Button full loading={busy} onClick={go} style={{ marginTop: 18 }}>
        Create channel
      </Button>
    </Modal>
  );
}

function NewDmModal({ onClose }) {
  const store = useStore();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const id = setTimeout(async () => {
      try {
        const users = await store.searchUsers(query);
        if (alive) setResults(users);
      } finally {
        if (alive) setLoading(false);
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [query]); // eslint-disable-line

  return (
    <Modal title="New encrypted DM" onClose={onClose} icon={<UserPlus size={20} color="var(--brand-bright)" />}>
      <div style={{ position: "relative", marginBottom: 12 }}>
        <Search size={16} color="var(--faint)" style={{ position: "absolute", left: 12, top: 13 }} />
        <input style={{ ...inputStyle, paddingLeft: 34 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people by name…" autoFocus />
      </div>
      <div style={{ minHeight: 120, maxHeight: 300, overflowY: "auto" }}>
        {loading && (
          <div style={{ display: "grid", placeItems: "center", padding: 24, color: "var(--faint)" }}>
            <Spinner />
          </div>
        )}
        {!loading && results.length === 0 && (
          <div style={{ textAlign: "center", padding: 24, color: "var(--faint)", fontSize: 13 }}>
            No one here yet. Register a second account in another browser to try DMs end to end.
          </div>
        )}
        {!loading &&
          results.map((u) => (
            <button
              key={u.id}
              onClick={async () => {
                await store.openDm(u.username);
                onClose();
              }}
              style={{ display: "flex", alignItems: "center", gap: 11, width: "100%", padding: "9px 10px", borderRadius: 10 }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--raised-2)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            >
              <Avatar id={u.id} name={u.displayName} size={36} />
              <div style={{ textAlign: "left", flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{u.displayName}</div>
                <div style={{ fontSize: 12, color: "var(--faint)" }}>@{u.username}</div>
              </div>
              <MessageSquare size={16} color="var(--brand-bright)" />
            </button>
          ))}
      </div>
    </Modal>
  );
}

/* ---- misc ---------------------------------------------------------------- */

function MobileNav({ pane, setPane, hasMembers }) {
  const items = [
    ["channels", <MessageSquare size={20} key="c" />, "Channels"],
    ["chat", <Hash size={20} key="h" />, "Chat"],
  ];
  if (hasMembers) items.push(["members", <Users size={20} key="m" />, "Members"]);
  return (
    <div
      style={{
        position: "fixed",
        bottom: 0,
        left: 0,
        right: 0,
        height: 56,
        background: "var(--abyss)",
        borderTop: "1px solid var(--line)",
        display: "flex",
        zIndex: 40,
      }}
    >
      {items.map(([k, icon, label]) => (
        <button
          key={k}
          onClick={() => setPane(k)}
          style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3, color: pane === k ? "var(--brand-bright)" : "var(--faint)", fontSize: 10 }}
        >
          {icon}
          {label}
        </button>
      ))}
    </div>
  );
}

function BannerHost() {
  const { banner } = useStore();
  if (!banner) return null;
  const colors = {
    error: ["rgba(240,97,109,0.15)", "var(--danger)"],
    ok: ["rgba(52,211,153,0.15)", "var(--enc)"],
    info: ["rgba(108,114,240,0.15)", "var(--brand-bright)"],
  };
  const [bg, fg] = colors[banner.kind] || colors.info;
  return (
    <div
      className="ec-fade"
      style={{
        position: "fixed",
        top: 16,
        left: "50%",
        transform: "translateX(-50%)",
        background: bg,
        color: fg,
        border: `1px solid ${fg}`,
        padding: "9px 16px",
        borderRadius: 10,
        fontSize: 13,
        fontWeight: 600,
        zIndex: 200,
        backdropFilter: "blur(8px)",
        maxWidth: "90vw",
      }}
    >
      {banner.text}
    </div>
  );
}

function useIsMobile() {
  const [mobile, setMobile] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 860 : false));
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const h = () => setMobile(mq.matches);
    h();
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);
  return mobile;
}

/* helpers */
function groupChannels(channels) {
  const text = channels.filter((c) => c.kind !== "voice");
  const voice = channels.filter((c) => c.kind === "voice");
  const out = [];
  if (text.length) out.push(["text", text]);
  if (voice.length) out.push(["voice", voice]);
  return out;
}
