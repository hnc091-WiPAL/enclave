import { useStore } from "./store.jsx";
import Auth from "./Auth.jsx";
import Chat from "./Chat.jsx";
import { Spinner } from "./ui.jsx";

export default function App() {
  const { phase } = useStore();

  if (phase === "loading") {
    return (
      <div style={{ height: "100%", display: "grid", placeItems: "center", background: "var(--abyss)" }}>
        <Spinner size={26} color="var(--brand)" />
      </div>
    );
  }

  if (phase === "ready") return <Chat />;
  return <Auth />; // 'auth' and 'locked' are handled inside Auth
}
