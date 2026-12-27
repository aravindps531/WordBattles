import { useCallback, useEffect, useState } from "preact/hooks";
import { Api, type ManagedRoom, type RoomMember, type AnySummary, type ChessSummary, type GameSummary, type GinSummary, type RummySummary, type GoSummary, type MeResponse, type SeaSummary, type WatchSummary } from "./api";
import { DEAL_CHOICES, MAX_CPUS, MAX_PLAYERS } from "../shared/rummy";
import type { Variant } from "../shared/constants";
import { enablePush, isIOS, isStandalone, pushState, syncSubscription, type PushState } from "./push";

function relTime(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

const ROOM_KEY = "swb-room";
function savedRoom(): string | null {
  try { return localStorage.getItem(ROOM_KEY); } catch { return null; }
}

export function HomePage({ api, token }: { api: Api; token: string }) {
  const [data, setData] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [room, setRoom] = useState<string | null>(savedRoom);
  const [managing, setManaging] = useState(false);

  useEffect(() => { try { localStorage.setItem("swb-home", location.pathname); } catch { /* ignore */ } }, []);

  const load = useCallback(() => {
    api.me(room).then((d) => {
      setData(d);
      setError(null);
      api.room = d.room.id;
      document.title = d.room.title;
      try { localStorage.setItem(ROOM_KEY, d.room.id); } catch { /* ignore */ }
    }).catch((e) => setError(e.message));
  }, [api, room]);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 30000);
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [load]);

  if (error && !data) {
    const offline = !navigator.onLine || /internet connection/i.test(error);
    return (
      <div class="page">
        <h1 class="title">Game Room</h1>
        {offline ? (
          <section class="card">
            <h2>You're offline</h2>
            <p class="muted">Online games need the internet. You can still play these on this device:</p>
            <div class="offline-choices">
              <a class="btn primary wide" href="/offline-words">Word Battles</a>
              <a class="btn primary wide" href="/offline-chess">Chess</a>
              <a class="btn primary wide" href="/offline-go">Go</a>
            </div>
          </section>
        ) : <p class="error-box">{error}</p>}
      </div>
    );
  }
  if (!data) return <div class="page"><p class="muted center">Loading...</p></div>;

  const needsMe = (g: AnySummary) => g.myTurn || !!g.unreadChat
    || (g.kind === "chess" && (g.pending !== null || g.cpuTurn)) || (g.kind === "go" && g.pending !== null);
  const active = data.games.filter((g) => g.status === "active");
  const mine = active.filter(needsMe);
  const waiting = active.filter((g) => !needsMe(g));
  const finished = data.games.filter((g) => g.status === "finished").slice(0, 10);
  const myTurnCount = active.filter((g) => g.myTurn).length;

  const multiRoom = data.rooms.length > 1;
  return (
    <div class="page">
      <h1 class="title">{data.room.title}</h1>
      {multiRoom && (
        <div class="room-switch" role="tablist" aria-label="Rooms">
          {data.rooms.map((r) => (
            <button key={r.id} role="tab" aria-selected={r.id === data.room.id}
              class={`room-chip ${r.id === data.room.id ? "on" : ""}`}
              onClick={() => { if (r.id !== data.room.id) { setData(null); setRoom(r.id); } }}>
              {r.name}{r.turns > 0 && <span class="badge">{r.turns}</span>}
            </button>
          ))}
        </div>
      )}
      <p class="hello">
        Hello, <b>{data.me.name}</b>{myTurnCount ? `. It's your turn in ${myTurnCount} game${myTurnCount > 1 ? "s" : ""}` : ""}
        {multiRoom || (data.room.name !== "Family" && data.room.name !== data.room.title) ? <> in <b>{data.room.name}</b></> : ""}.
      </p>
      {data.room.isOwner && (
        <button class="btn manage-btn" onClick={() => setManaging(true)}>Manage {data.room.name}</button>
      )}
      {managing && <ManageRoom api={api} roomId={data.room.id} ownerName={data.me.name} onClose={() => { setManaging(false); load(); }} />}

      <NotificationsCard api={api} />

      {mine.length > 0 && <Section title="Your turn" games={mine} token={token} meId={data.me.id} />}
      {waiting.length > 0 && <Section title="Waiting for others" games={waiting} token={token} meId={data.me.id} />}
      {active.length === 0 && <p class="muted">No games in progress. Start one below.</p>}

      {data.poker && (
        <a class={`card poker-entry ${data.poker.myTurn ? "mine" : ""}`} href={`/p/${token}/poker/${data.room.id}`}>
          <span>
            <b>Poker table</b><br />
            <span class="muted small">
              {data.poker.myTurn ? "It's your turn to act."
                : data.poker.seated.length ? `At the table: ${data.poker.seated.join(", ")}${data.poker.playing ? ". Hand in progress." : "."}`
                : "Texas Hold'em, blinds 5 and 10. No one is sitting yet."}
            </span>
          </span>
          <span class="btn primary">Open</span>
        </a>
      )}

      <NewGame api={api} token={token} family={data.family} />

      {(data.familyGames?.length ?? 0) > 0 && <FamilyGames games={data.familyGames!} token={token} roomName={data.room.name} />}

      {finished.length > 0 && <Section title="Finished" games={finished} token={token} meId={data.me.id} />}

      <p class="muted small center footer-note">
        Keep this page's link private: it signs you in. Word Battles checks words against the Collins (UK/India) and North American word lists.
      </p>
    </div>
  );
}

function NewGame({ api, token, family }: { api: Api; token: string; family: { id: string; name: string }[] }) {
  const [kind, setKind] = useState<"words" | "chess" | "go" | "sea" | "gin" | "rummy">("words");
  const [seaSize, setSeaSize] = useState<8 | 10>(10);
  const [wordVariant, setWordVariant] = useState<Variant>("standard");
  const [liveTries, setLiveTries] = useState(true);
  const [seaCpu, setSeaCpu] = useState<"easy" | "smart">("easy");
  const [goSize, setGoSize] = useState<9 | 13>(9);
  const [handicap, setHandicap] = useState(0);
  const [goColor, setGoColor] = useState<"random" | "b" | "w">("random");
  const [picking, setPicking] = useState<Set<string>>(new Set());
  const [opponent, setOpponent] = useState<string>("");
  const [level, setLevel] = useState(3);
  const [color, setColor] = useState<"random" | "w" | "b">("random");
  const [creating, setCreating] = useState(false);

  const startWords = async () => {
    setCreating(true);
    try {
      const { id } = await api.createGame([...picking], wordVariant, liveTries);
      location.href = `/p/${token}/g/${id}`;
    } catch (e) { alert((e as Error).message); setCreating(false); }
  };
  const startChess = async () => {
    setCreating(true);
    try {
      const { id } = await api.createChess(
        opponent === "cpu" ? { cpuLevel: level, color } : { opponentId: opponent, color },
      );
      location.href = `/p/${token}/c/${id}`;
    } catch (e) { alert((e as Error).message); setCreating(false); }
  };

  const startGo = async () => {
    setCreating(true);
    try {
      const { id } = await api.createGo({
        opponentId: opponent, size: goSize, handicap,
        color: goColor,
      });
      location.href = `/p/${token}/go/${id}`;
    } catch (e) { alert((e as Error).message); setCreating(false); }
  };
  const startGin = async () => {
    setCreating(true);
    try {
      const { id } = await api.createGin(opponent === "cpu" ? { cpu: true } : { opponentId: opponent });
      location.href = `/p/${token}/gin/${id}`;
    } catch (e) { alert((e as Error).message); setCreating(false); }
  };
  const [rummyWith, setRummyWith] = useState<Set<string>>(new Set());
  const [cpus, setCpus] = useState(0);
  const [deals, setDeals] = useState<number>(3);
  const table = 1 + rummyWith.size + cpus;
  const startRummy = async () => {
    setCreating(true);
    try {
      const { id } = await api.createRummy({ playerIds: [...rummyWith], cpus, deals });
      location.href = `/p/${token}/rummy/${id}`;
    } catch (e) { alert((e as Error).message); setCreating(false); }
  };
  const maxHandicap = goSize === 9 ? 5 : 9;
  const startSea = async () => {
    setCreating(true);
    try {
      const { id } = await api.createSea(opponent === "cpu" ? { cpu: seaCpu, size: seaSize } : { opponentId: opponent, size: seaSize });
      location.href = `/p/${token}/sea/${id}`;
    } catch (e) { alert((e as Error).message); setCreating(false); }
  };

  return (
    <section class="card">
      <h2>Start a new game</h2>
      <div class="tabs kinds" role="tablist">
        <button role="tab" aria-selected={kind === "words"} class={`tab ${kind === "words" ? "on" : ""}`} onClick={() => setKind("words")}>Word Battles</button>
        <button role="tab" aria-selected={kind === "chess"} class={`tab ${kind === "chess" ? "on" : ""}`} onClick={() => { setKind("chess"); }}>Chess</button>
        <button role="tab" aria-selected={kind === "go"} class={`tab ${kind === "go" ? "on" : ""}`} onClick={() => { setKind("go"); if (opponent === "cpu") setOpponent(""); }}>Go</button>
        <button role="tab" aria-selected={kind === "sea"} class={`tab ${kind === "sea" ? "on" : ""}`} onClick={() => setKind("sea")}>Sea Battle</button>
        <button role="tab" aria-selected={kind === "gin"} class={`tab ${kind === "gin" ? "on" : ""}`} onClick={() => setKind("gin")}>Gin Rummy</button>
        <button role="tab" aria-selected={kind === "rummy"} class={`tab ${kind === "rummy" ? "on" : ""}`} onClick={() => setKind("rummy")}>Indian Rummy</button>
      </div>

      {kind === "words" ? (
        family.length === 0 ? <><p class="muted">No one else is in this room yet.</p><a class="offline-link" href="/offline-words">Play on one device, passing it around (works without internet) &rarr;</a></> : (
          <>
            <p class="muted small">Board</p>
            <div class="pick">
              {([["standard", "Standard 15\u00d715"], ["mega", "Mega 21\u00d721"], ["wild", "Mega Wild"]] as const).map(([v, label]) => (
                <label key={v} class={`chip ${wordVariant === v ? "on" : ""}`}>
                  <input type="radio" name="wvar" checked={wordVariant === v} onChange={() => setWordVariant(v)} />
                  {label}
                </label>
              ))}
            </div>
            {wordVariant === "wild" && (
              <p class="muted small">Mega Wild: the Mega board plus 12 mystery squares hiding wildcards: Bomb, Earthquake, Thief, Alchemist and Encore.</p>
            )}
            {wordVariant === "mega" && (
              <p class="muted small">Mega: 225 tiles, 8-tile racks, quadruple squares. Games run about twice as long; best for 3 to 4 players and on tablets.</p>
            )}
            <label class="setting">
              <input type="checkbox" checked={liveTries} onChange={(e) => setLiveTries((e.target as HTMLInputElement).checked)} />
              Show everyone's tries live (others see tiles you're arranging, so they learn some of your letters)
            </label>
            <p class="muted small">Pick 1 to 3 people. The starting order is drawn at random.</p>
            <div class="pick">
              {family.map((p) => (
                <label key={p.id} class={`chip ${picking.has(p.id) ? "on" : ""}`}>
                  <input type="checkbox" checked={picking.has(p.id)} disabled={!picking.has(p.id) && picking.size >= 3}
                    onChange={() => setPicking((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })} />
                  {p.name}
                </label>
              ))}
            </div>
            <button class="btn primary wide" disabled={picking.size === 0 || creating} onClick={startWords}>
              {creating ? "Starting..." : `Start ${wordVariant === "wild" ? "Mega Wild" : wordVariant === "mega" ? "Mega Word Battle" : "Word Battle"}${picking.size ? ` with ${picking.size + 1} players` : ""}`}
            </button>
            <a class="offline-link" href="/offline-words">Play on one device, passing it around (works without internet) &rarr;</a>
          </>
        )
      ) : kind === "rummy" ? (
        <>
          <p class="muted small">Pick who's playing: 2 to {MAX_PLAYERS} at the table, counting you and any computers.</p>
          <div class="pick">
            {family.map((p) => (
              <label key={p.id} class={`chip ${rummyWith.has(p.id) ? "on" : ""}`}>
                <input type="checkbox" checked={rummyWith.has(p.id)} disabled={!rummyWith.has(p.id) && table >= MAX_PLAYERS}
                  onChange={() => setRummyWith((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })} />
                {p.name}
              </label>
            ))}
          </div>
          <p class="muted small">Computer players</p>
          <div class="pick">
            {Array.from({ length: MAX_CPUS + 1 }, (_, n) => (
              <label key={n} class={`chip ${cpus === n ? "on" : ""}`}>
                <input type="radio" name="rcpu" checked={cpus === n} disabled={1 + rummyWith.size + n > MAX_PLAYERS} onChange={() => setCpus(n)} />
                {n || "None"}
              </label>
            ))}
          </div>
          <p class="muted small">Deals (the lowest total at the end wins)</p>
          <div class="pick">
            {DEAL_CHOICES.map((n) => (
              <label key={n} class={`chip ${deals === n ? "on" : ""}`}>
                <input type="radio" name="rdeals" checked={deals === n} onChange={() => setDeals(n)} />
                {n}
              </label>
            ))}
          </div>
          <button class="btn primary wide" disabled={table < 2 || creating} onClick={startRummy}>
            {creating ? "Starting..." : `Start Indian Rummy${table > 1 ? ` with ${table} players` : ""}`}
          </button>
        </>
      ) : kind === "gin" ? (
        <>
          <p class="muted small">Play against</p>
          <div class="pick">
            {family.map((p) => (
              <label key={p.id} class={`chip ${opponent === p.id ? "on" : ""}`}>
                <input type="radio" name="ropp" checked={opponent === p.id} onChange={() => setOpponent(p.id)} />
                {p.name}
              </label>
            ))}
            <label class={`chip ${opponent === "cpu" ? "on" : ""}`}>
              <input type="radio" name="ropp" checked={opponent === "cpu"} onChange={() => setOpponent("cpu")} />
              Computer
            </label>
          </div>
          <p class="muted small">Ten cards each, first to 100 points. Take your turns whenever you like.</p>
          <button class="btn primary wide" disabled={!opponent || creating} onClick={startGin}>
            {creating ? "Starting..." : "Start Gin Rummy"}
          </button>
        </>
      ) : kind === "sea" ? (
        <>
          <p class="muted small">Play against</p>
          <div class="pick">
            {family.map((p) => (
              <label key={p.id} class={`chip ${opponent === p.id ? "on" : ""}`}>
                <input type="radio" name="sopp" checked={opponent === p.id} onChange={() => setOpponent(p.id)} />
                {p.name}
              </label>
            ))}
            <label class={`chip ${opponent === "cpu" ? "on" : ""}`}>
              <input type="radio" name="sopp" checked={opponent === "cpu"} onChange={() => setOpponent("cpu")} />
              Computer
            </label>
          </div>
          {opponent === "cpu" && (
            <div class="pick">
              {([["easy", "Easy"], ["smart", "Smart"]] as const).map(([v, label]) => (
                <label key={v} class={`chip ${seaCpu === v ? "on" : ""}`}>
                  <input type="radio" name="scpu" checked={seaCpu === v} onChange={() => setSeaCpu(v)} />
                  {label}
                </label>
              ))}
            </div>
          )}
          <p class="muted small">Board</p>
          <div class="pick">
            {([[10, "10\u00d710, 5 ships"], [8, "8\u00d78 quick, 4 ships"]] as const).map(([v, label]) => (
              <label key={v} class={`chip ${seaSize === v ? "on" : ""}`}>
                <input type="radio" name="ssize" checked={seaSize === v} onChange={() => setSeaSize(v)} />
                {label}
              </label>
            ))}
          </div>
          <button class="btn primary wide" disabled={!opponent || creating} onClick={startSea}>
            {creating ? "Starting..." : "Start Sea Battle"}
          </button>
        </>
      ) : kind === "go" ? (
        family.length === 0 ? <><p class="muted">No one else is in this room yet.</p><a class="offline-link" href="/offline-go">Play on this device, even without internet &rarr;</a></> : (
          <>
            <p class="muted small">Play against</p>
            <div class="pick">
              {family.map((p) => (
                <label key={p.id} class={`chip ${opponent === p.id ? "on" : ""}`}>
                  <input type="radio" name="gopp" checked={opponent === p.id} onChange={() => setOpponent(p.id)} />
                  {p.name}
                </label>
              ))}
            </div>
            <p class="muted small">Board size</p>
            <div class="pick">
              {([9, 13] as const).map((sz) => (
                <label key={sz} class={`chip ${goSize === sz ? "on" : ""}`}>
                  <input type="radio" name="gsize" checked={goSize === sz} onChange={() => { setGoSize(sz); setHandicap((h) => Math.min(h, sz === 9 ? 5 : 9)); }} />
                  {sz}&times;{sz}
                </label>
              ))}
            </div>
            <p class="muted small">Handicap (extra stones for Black, the less experienced player)</p>
            <div class="pick">
              {[0, ...Array.from({ length: maxHandicap - 1 }, (_, i) => i + 2)].map((h) => (
                <label key={h} class={`chip ${handicap === h ? "on" : ""}`}>
                  <input type="radio" name="ghc" checked={handicap === h} onChange={() => setHandicap(h)} />
                  {h === 0 ? "None" : h}
                </label>
              ))}
            </div>
            <p class="muted small">Your stones</p>
            <div class="pick">
              {([["random", "Random"], ["b", "Black"], ["w", "White"]] as const).map(([v, label]) => (
                <label key={v} class={`chip ${goColor === v ? "on" : ""}`}>
                  <input type="radio" name="gcolor" checked={goColor === v} onChange={() => setGoColor(v)} />
                  {label}
                </label>
              ))}
            </div>
            {handicap > 0 && goColor === "random" && <p class="muted small">Tip: with a handicap, choose who plays Black instead of Random.</p>}
            <button class="btn primary wide" disabled={!opponent || opponent === "cpu" || creating} onClick={startGo}>
              {creating ? "Starting..." : `Start ${goSize}x${goSize} Go game`}
            </button>
            <a class="offline-link" href="/offline-go">Play on this device, even without internet &rarr;</a>
          </>
        )
      ) : (
        <>
          <p class="muted small">Play against</p>
          <div class="pick">
            {family.map((p) => (
              <label key={p.id} class={`chip ${opponent === p.id ? "on" : ""}`}>
                <input type="radio" name="opp" checked={opponent === p.id} onChange={() => setOpponent(p.id)} />
                {p.name}
              </label>
            ))}
            <label class={`chip ${opponent === "cpu" ? "on" : ""}`}>
              <input type="radio" name="opp" checked={opponent === "cpu"} onChange={() => setOpponent("cpu")} />
              Computer
            </label>
          </div>
          {opponent === "cpu" && (
            <label class="field small-field">Computer level: {level} {level <= 2 ? "(gentle)" : level >= 7 ? "(very strong)" : ""}
              <input type="range" min={1} max={8} value={level} onInput={(e) => setLevel(Number((e.target as HTMLInputElement).value))} />
            </label>
          )}
          <p class="muted small">Your colour</p>
          <div class="pick">
            {([["random", "Random"], ["w", "White"], ["b", "Black"]] as const).map(([v, label]) => (
              <label key={v} class={`chip ${color === v ? "on" : ""}`}>
                <input type="radio" name="color" checked={color === v} onChange={() => setColor(v)} />
                {label}
              </label>
            ))}
          </div>
          <button class="btn primary wide" disabled={!opponent || creating} onClick={startChess}>
            {creating ? "Starting..." : "Start chess game"}
          </button>
          <a class="offline-link" href="/offline-chess">Play on this device, even without internet (3D board) &rarr;</a>
        </>
      )}
    </section>
  );
}

function Section({ title, games, token, meId }: { title: string; games: AnySummary[]; token: string; meId: string }) {
  return (
    <section>
      <h2 class="section-title">{title}</h2>
      <ul class="games">
        {games.map((g) => (
          <li key={g.id}>{g.kind === "rummy" ? <RummyCard g={g as RummySummary & { unreadChat?: number }} token={token} /> : g.kind === "gin" ? <GinCard g={g as GinSummary & { unreadChat?: number }} token={token} /> : g.kind === "sea" ? <SeaCard g={g as SeaSummary & { unreadChat?: number }} token={token} /> : g.kind === "go" ? <GoCard g={g as GoSummary & { unreadChat?: number }} token={token} /> : g.kind === "chess" ? <ChessCard g={g as ChessSummary & { unreadChat?: number }} token={token} /> : <WordsCard g={g as GameSummary & { unreadChat?: number }} token={token} meId={meId} />}</li>
        ))}
      </ul>
    </section>
  );
}

const KIND_LABEL = { words: "Word Battle", chess: "Chess", go: "Go", sea: "Sea Battle", gin: "Gin Rummy", rummy: "Indian Rummy" } as const;
const KIND_PATH = { words: "g", chess: "c", go: "go", sea: "sea", gin: "gin", rummy: "rummy" } as const;

function FamilyGames({ games, token, roomName }: { games: WatchSummary[]; token: string; roomName: string }) {
  const active = games.filter((g) => g.status === "active");
  const finished = games.filter((g) => g.status === "finished");
  return (
    <details class="family-section" open>
      <summary><h2 class="section-title">{roomName === "Family" ? "Family games" : `Games in ${roomName}`} to watch ({games.length}) &#9662;</h2></summary>
      <ul class="games">
        {[...active, ...finished].map((g) => (
          <li key={g.id}>
            <a class="game-card watch" href={`/p/${token}/${KIND_PATH[g.kind]}/${g.id}`}>
              <div class="gc-head">
                <span class="gc-title">{g.variant === "wild" ? "Mega Wild" : g.variant === "mega" ? "Mega Word Battle" : KIND_LABEL[g.kind]}: {g.title}</span>
                <span class="gc-status">{g.status === "finished" ? "Finished" : "Watch"}</span>
              </div>
              {g.scores && (
                <div class="gc-scores">
                  {g.scores.map((s) => <span key={s.name}>{s.name} <b>{s.score}</b></span>)}
                </div>
              )}
              <div class="gc-last muted small">
                {g.endText ?? (g.status === "active" ? `${g.turnName}${g.turnName === "Counting" || g.turnName === "Placing ships" ? "" : "'s turn"}` : "")}
                {g.lastMove && !g.endText ? ` \u00b7 ${g.lastMove}` : ""} &middot; {relTime(g.updatedAt)}
              </div>
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

function RummyCard({ g, token }: { g: RummySummary & { unreadChat?: number }; token: string }) {
  const status = g.status === "finished" ? (g.winnerIsMe ? "You won" : "Finished") : g.left ? "You left" : g.myTurn ? "Your turn" : `${g.turnName}'s turn`;
  return (
    <a class={`game-card ${g.myTurn ? "mine" : ""}`} href={`/p/${token}/rummy/${g.id}`}>
      <div class="gc-head">
        <span class="gc-title"><span class="kind-icon" aria-hidden="true">&#9829;&#xFE0E;</span> Indian Rummy with {g.others.join(", ")}</span>
        <span class={`gc-status ${g.myTurn ? "mine" : ""}`}>{status}</span>
      </div>
      <div class="gc-scores">
        {g.scores.map((s) => <span key={s.name}>{s.name} <b>{s.score}</b></span>)}
        <span>Deal {g.dealNo} of {g.deals}</span>
      </div>
      {(g.endText || g.lastMove) && <div class="gc-last muted small">{g.endText ?? g.lastMove} &middot; {relTime(g.updatedAt)}</div>}
      {!!g.unreadChat && <div class="gc-chat">{g.unreadChat} new message{g.unreadChat > 1 ? "s" : ""}</div>}
    </a>
  );
}

function GinCard({ g, token }: { g: GinSummary & { unreadChat?: number }; token: string }) {
  const status = g.status === "finished" ? (g.winnerIsMe ? "You won" : `${g.opponent} won`) : g.myTurn ? "Your turn" : `${g.turnName}'s turn`;
  return (
    <a class={`game-card ${g.myTurn ? "mine" : ""}`} href={`/p/${token}/gin/${g.id}`}>
      <div class="gc-head">
        <span class="gc-title"><span class="kind-icon" aria-hidden="true">&#9824;&#xFE0E;</span> Gin Rummy vs {g.opponent}</span>
        <span class={`gc-status ${g.myTurn ? "mine" : ""}`}>{status}</span>
      </div>
      <div class="gc-scores">
        <span>You <b>{g.myScore}</b></span>
        <span>{g.opponent} <b>{g.theirScore}</b></span>
        <span>Deal {g.dealNo}</span>
      </div>
      {(g.endText || g.lastMove) && <div class="gc-last muted small">{g.endText ?? g.lastMove} &middot; {relTime(g.updatedAt)}</div>}
      {!!g.unreadChat && <div class="gc-chat">{g.unreadChat} new message{g.unreadChat > 1 ? "s" : ""}</div>}
    </a>
  );
}

function SeaCard({ g, token }: { g: SeaSummary & { unreadChat?: number }; token: string }) {
  const status = g.status === "finished" ? (g.winnerIsMe === null ? "Draw" : g.winnerIsMe ? "You won" : `${g.opponent} won`)
    : g.phase === "setup" ? (g.myTurn ? "Place ships" : "Waiting")
    : g.myTurn ? "Your turn" : `${g.turnName}'s turn`;
  return (
    <a class={`game-card ${g.myTurn ? "mine" : ""}`} href={`/p/${token}/sea/${g.id}`}>
      <div class="gc-head">
        <span class="gc-title"><span class="kind-icon" aria-hidden="true">&#9875;</span> Sea Battle vs {g.opponent}</span>
        <span class={`gc-status ${g.myTurn && g.status === "active" ? "mine" : ""}`}>{status}</span>
      </div>
      {g.myShips !== null && (
        <div class="gc-scores">
          <span>Your ships <b>{g.myShips}</b></span>
          <span>Theirs <b>{g.theirShips}</b></span>
          <span>{g.size}&times;{g.size}</span>
        </div>
      )}
      {(g.endText || g.lastMove) && <div class="gc-last muted small">{g.endText ?? g.lastMove} &middot; {relTime(g.updatedAt)}</div>}
      {!!g.unreadChat && <div class="gc-chat">{g.unreadChat} new message{g.unreadChat > 1 ? "s" : ""}</div>}
    </a>
  );
}

function GoCard({ g, token }: { g: GoSummary & { unreadChat?: number }; token: string }) {
  const attention = g.myTurn || g.pending !== null;
  const status = g.status === "finished" ? (g.winnerIsMe ? "You won" : `${g.opponent} won`)
    : g.pending === "takeback" ? "Takeback asked"
    : g.phase === "scoring" ? (g.myTurn ? "Count & accept" : "Counting")
    : g.myTurn ? "Your move" : `${g.turnName}'s move`;
  return (
    <a class={`game-card ${attention ? "mine" : ""}`} href={`/p/${token}/go/${g.id}`}>
      <div class="gc-head">
        <span class="gc-title"><span class="kind-icon go-icon" aria-hidden="true" /> Go vs {g.opponent}</span>
        <span class={`gc-status ${attention && g.status === "active" ? "mine" : ""}`}>{status}</span>
      </div>
      <div class="gc-scores">
        <span>You play <b>{g.myColor === "b" ? "Black" : "White"}</b></span>
        <span>{g.size}&times;{g.size}</span>
        <span>Move {g.moveNumber}</span>
      </div>
      {(g.endText || g.lastMove) && <div class="gc-last muted small">{g.endText ?? g.lastMove} &middot; {relTime(g.updatedAt)}</div>}
      {!!g.unreadChat && <div class="gc-chat">{g.unreadChat} new message{g.unreadChat > 1 ? "s" : ""}</div>}
    </a>
  );
}

function ChessCard({ g, token }: { g: ChessSummary & { unreadChat?: number }; token: string }) {
  const attention = g.myTurn || g.pending !== null || g.cpuTurn;
  const status = g.status === "finished"
    ? (g.result === "1/2-1/2" ? "Draw" : (g.result === "1-0") === (g.myColor === "w") ? "You won" : `${g.opponent} won`)
    : g.pending === "draw" ? "Draw offered"
    : g.pending === "takeback" ? "Takeback asked"
    : g.myTurn ? "Your move"
    : g.cpuTurn ? "Computer's move"
    : `${g.turnName}'s move`;
  return (
    <a class={`game-card ${attention ? "mine" : ""}`} href={`/p/${token}/c/${g.id}`}>
      <div class="gc-head">
        <span class="gc-title"><span class="kind-icon" aria-hidden="true">&#9822;</span> Chess vs {g.opponent}</span>
        <span class={`gc-status ${attention && g.status === "active" ? "mine" : ""}`}>{status}</span>
      </div>
      <div class="gc-scores">
        <span>You play <b>{g.myColor === "w" ? "White" : "Black"}</b></span>
        <span>Move {g.moveNumber}</span>
      </div>
      {(g.endText || g.lastMove) && (
        <div class="gc-last muted small">{g.endText ?? g.lastMove} &middot; {relTime(g.updatedAt)}</div>
      )}
      {!!g.unreadChat && <div class="gc-chat">{g.unreadChat} new message{g.unreadChat > 1 ? "s" : ""}</div>}
    </a>
  );
}

function WordsCard({ g, token, meId }: { g: GameSummary & { unreadChat?: number }; token: string; meId: string }) {
  const others = g.players.filter((p) => p.id !== meId).map((p) => p.name);
  const turnPlayer = g.players[g.turn];
  return (
    <a class={`game-card ${g.myTurn ? "mine" : ""}`} href={`/p/${token}/g/${g.id}`}>
      <div class="gc-head">
        <span class="gc-title"><span class="kind-icon" aria-hidden="true">{g.variant === "wild" ? "!" : g.variant === "mega" ? "M" : "W"}</span> {g.variant === "wild" ? "Mega Wild" : g.variant === "mega" ? "Mega words" : "Words"} with {others.join(", ")}</span>
        <span class={`gc-status ${g.myTurn ? "mine" : ""}`}>
          {g.status === "finished"
            ? `${g.winners.map((w) => (g.players[w].id === meId ? "You" : g.players[w].name)).join(" & ")} won`
            : g.myTurn ? "Your turn" : `${turnPlayer.name}'s turn`}
        </span>
      </div>
      <div class="gc-scores">
        {g.players.map((p, i) => (
          <span key={p.id} class={`gc-score ${g.status === "active" && i === g.turn ? "turn" : ""}`}>
            {p.id === meId ? "You" : p.name} <b>{p.score}</b>
          </span>
        ))}
      </div>
      {g.lastMove && <div class="gc-last muted small">{g.lastMove} &middot; {relTime(g.updatedAt)}</div>}
      {!!g.unreadChat && <div class="gc-chat">{g.unreadChat} new message{g.unreadChat > 1 ? "s" : ""}</div>}
    </a>
  );
}

function NotificationsCard({ api }: { api: Api }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    pushState().then((s) => {
      setState(s);
      if (s === "granted") syncSubscription(api).catch(() => {});
    });
  }, [api]);

  if (!state || state === "unconfigured") return null;

  if (state === "granted") {
    return (
      <p class="muted small notif-ok">
        Notifications are on for this device.{" "}
        <button class="link-btn" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await syncSubscription(api); await api.testPush(); setNote("Test sent. It should arrive in a few seconds."); }
          catch (e) { setNote((e as Error).message); }
          setBusy(false);
        }}>Send a test</button>
        {note && <span> {note}</span>}
      </p>
    );
  }

  return (
    <section class="card notif">
      <h2>Get told when it's your turn</h2>
      {state === "ios-install" && (
        <ol class="steps">
          <li>Tap the <b>Share</b> button in Safari (the square with an arrow).</li>
          <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          <li>Open <b>Word Battles</b> from your home screen and come back here to turn on notifications.</li>
        </ol>
      )}
      {state === "unsupported" && (
        <p class="muted">This browser can't show notifications. On Android use Chrome; on iPhone or iPad, add this page to your home screen from Safari.</p>
      )}
      {state === "denied" && (
        <p class="muted">Notifications are blocked for this site. Turn them on in your browser or device settings for this site, then reload.</p>
      )}
      {state === "default" && (
        <>
          <p class="muted">We'll send a notification when someone plays and it's your turn.</p>
          <button class="btn primary wide" disabled={busy} onClick={async () => {
            setBusy(true);
            try { setState(await enablePush(api)); } catch (e) { setNote((e as Error).message); }
            setBusy(false);
          }}>Turn on notifications</button>
          {isIOS() && !isStandalone() && <p class="muted small">Tip: add this page to your home screen first.</p>}
          {note && <p class="msg error">{note}</p>}
        </>
      )}
    </section>
  );
}

function ManageRoom({ api, roomId, ownerName, onClose }: { api: Api; roomId: string; ownerName: string; onClose: () => void }) {
  const [room, setRoom] = useState<ManagedRoom | null>(null);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [name, setName] = useState("");
  const [roomName, setRoomName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ name: string; link: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.manageRoom(roomId).then((r) => { setRoom(r.room); setRoomName(r.room.name); setMembers(r.members); })
      .catch((e) => setError((e as Error).message));
  }, [api, roomId]);
  useEffect(load, [load]);

  const invite = (who: string, link: string) =>
    `Hi ${who}! ${ownerName} has invited you to play word games and more in "${room?.name}".\n\nYour personal link:\n${link}\n\nOpen it, then add it to your home screen. Please don't share this link.`;

  const add = async (e: Event) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api.addRoomMember(roomId, name);
      setAdded({ name: r.player.name, link: r.player.link });
      setName("");
      load();
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  };
  const remove = async (m: RoomMember) => {
    if (!confirm(`Remove ${m.name} from ${room?.name}? They'll leave any games they're playing here.`)) return;
    try { await api.removeRoomMember(roomId, m.id); load(); } catch (err) { setError((err as Error).message); }
  };
  const rename = async () => {
    try { await api.renameRoom(roomId, roomName); load(); } catch (err) { setError((err as Error).message); }
  };

  return (
    <div class="modal-back" onClick={onClose}>
      <div class="modal manage" role="dialog" aria-label="Manage room" onClick={(e) => e.stopPropagation()}>
        <h3>Manage {room?.name ?? "room"}</h3>
        {error && <p class="msg error">{error}</p>}

        <form class="row" onSubmit={add}>
          <input placeholder="Friend's name" value={name} maxLength={30} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button class="btn primary" disabled={!name.trim() || busy}>Add</button>
        </form>
        {added && (
          <div class="added card">
            <p class="added-text"><b>{added.name}</b> was added. Send them their link:</p>
            <div class="row">
              <a class="btn primary" href={`https://wa.me/?text=${encodeURIComponent(invite(added.name, added.link))}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
              <button class="btn" onClick={() => navigator.clipboard?.writeText(added.link)}>Copy link</button>
            </div>
          </div>
        )}

        {room?.private && (
          <p class="muted small">
            This room is private: the site's admin page doesn't show who is in it, its games or anyone's link. As the owner, you can see the links of people who are only in this room, and a link opens everything that person can see.
            {room.linkReplacedAt && <><br /><b>Your personal link was last replaced on {new Date(room.linkReplacedAt).toLocaleString()}.</b> If that wasn't you, ask whoever runs the site.</>}
          </p>
        )}
        <h4 class="muted small">People in this room ({members.length})</h4>
        <ul class="member-list">
          {members.map((m) => (
            <li key={m.id}>
              <span class="member-name">{m.name}{m.isOwner ? " (you, owner)" : ""}</span>
              {m.link && (
                <a class="link-btn small" href={`https://wa.me/?text=${encodeURIComponent(invite(m.name, m.link))}`} target="_blank" rel="noreferrer">Resend link</a>
              )}
              {!m.isOwner && <button class="link-btn small danger" onClick={() => remove(m)}>Remove</button>}
            </li>
          ))}
        </ul>

        {room && (
          <label class="setting">
            <input type="checkbox" checked={room.poker} onChange={async (e) => {
              try { await api.setRoomPoker(roomId, (e.target as HTMLInputElement).checked); load(); } catch (err) { setError((err as Error).message); }
            }} />
            Poker table (play chips only)
          </label>
        )}
        <details>
          <summary class="muted small">Rename room</summary>
          <div class="row">
            <input value={roomName} maxLength={30} onInput={(e) => setRoomName((e.target as HTMLInputElement).value)} />
            <button class="btn" disabled={!roomName.trim() || roomName === room?.name} onClick={rename}>Save</button>
          </div>
        </details>
        <button class="btn wide" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
