import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { Api } from "./api";
import { AdminPage } from "./Admin";
import { ChessPage } from "./Chess";
import { GamePage } from "./Game";
import { GoPage } from "./GoGame";
import { GinPage } from "./GinGame";
import { RummyPage } from "./RummyGame";
import { SeaPage } from "./SeaGame";
import { HomePage } from "./Home";
import { JoinPage } from "./Join";
import { PokerPage } from "./Poker";
import { registerServiceWorker } from "./push";
import { UpdateBar } from "./Update";
import "./styles.css";

type OfflineComp = (p: { backHref: string | null }) => preact.JSX.Element;
const OFFLINE: Record<string, { label: string; load: () => Promise<OfflineComp> }> = {
  "/offline-chess": { label: "chess", load: () => import("./offline/OfflineChess").then((m) => m.OfflineChess) },
  "/offline-go": { label: "Go", load: () => import("./offline/OfflineGo").then((m) => m.OfflineGo) },
  "/offline-words": { label: "Word Battles", load: () => import("./offline/OfflineWords").then((m) => m.OfflineWords) },
};

/** Loads an offline game module only when it's opened (offline chess includes the 3D engine). */
function OfflineRoute({ path }: { path: string }) {
  const [Comp, setComp] = useState<null | OfflineComp>(null);
  useEffect(() => { OFFLINE[path].load().then((c) => setComp(() => c)); }, [path]);
  let back: string | null = null;
  try { back = localStorage.getItem("swb-home"); } catch { /* ignore */ }
  return Comp ? <Comp backHref={back} /> : <div class="page"><p class="muted center">Loading {OFFLINE[path].label}...</p></div>;
}

function App() {
  const path = location.pathname;
  const m = /^\/p\/([\w-]+)(?:\/(g|c|go|sea|gin|rummy|poker)\/([\w-]+))?\/?$/.exec(path);
  const token = m?.[1];
  const api = useMemo(() => (token ? new Api(token) : null), [token]);

  if (path.startsWith("/admin")) return <AdminPage />;
  const join = /^\/join\/([\w-]+)\/?$/.exec(path);
  if (join) return <JoinPage code={join[1]} />;
  const offline = Object.keys(OFFLINE).find((k) => path === k || path === k + "/");
  if (offline) return <OfflineRoute path={offline} />;
  if (api && token && m?.[2] === "c") return <ChessPage api={api} token={token} gameId={m[3]} />;
  if (api && token && m?.[2] === "gin") return <GinPage api={api} token={token} gameId={m[3]} />;
  if (api && token && m?.[2] === "rummy") return <RummyPage api={api} token={token} gameId={m[3]} />;
  if (api && token && m?.[2] === "sea") return <SeaPage api={api} token={token} gameId={m[3]} />;
  if (api && token && m?.[2] === "poker") return <PokerPage api={api} token={token} roomId={m[3]} />;
  if (api && token && m?.[2] === "go") return <GoPage api={api} token={token} gameId={m[3]} />;
  if (api && token && m?.[2] === "g") return <GamePage api={api} token={token} gameId={m[3]} />;
  if (api && token) return <HomePage api={api} token={token} />;
  return (
    <div class="page">
      <h1 class="title">Game Room</h1>
      <p>This is a private family games site. Open the personal link you were sent to play.</p>
    </div>
  );
}

registerServiceWorker();
render(<><UpdateBar /><App /></>, document.getElementById("app")!);
