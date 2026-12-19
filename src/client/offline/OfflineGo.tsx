import { useMemo, useState } from "preact/hooks";
import {
  describeGoEnd, groupAt, MAX_HANDICAP, playerOf, pointName, scoreGame, tryPlace,
  type GoColor, type GoSize,
} from "../../shared/go";
import { GoBoard, groupsInAtari } from "../GoBoard";
import { GoHowTo, HowToButton, HowToPanel, useHowTo } from "../HowTo";
import {
  acceptBoth, canUndo, currentBoard, goStore, markDead, newGoGame, other, passTurn, playPoint, resignAs, resume,
  turnOf, undo, type LocalGo,
} from "./localGo";
import { when } from "./localStore";

const CONFIRM_KEY = "swb-offline-go-confirm";
const HINTS_KEY = "swb-offline-go-hints";

function readBool(key: string, fallback: boolean) {
  try { const v = localStorage.getItem(key); return v === null ? fallback : v === "1"; } catch { return fallback; }
}
function writeBool(key: string, v: boolean) {
  try { localStorage.setItem(key, v ? "1" : "0"); } catch { /* ignore */ }
}

export function OfflineGo({ backHref }: { backHref: string | null }) {
  const [gameId, setGameId] = useState<string | null>(() => new URLSearchParams(location.search).get("game"));
  const open = (id: string | null) => {
    setGameId(id);
    const u = new URL(location.href);
    if (id) u.searchParams.set("game", id); else u.searchParams.delete("game");
    history.replaceState(null, "", u.toString());
  };
  return gameId && goStore.get(gameId)
    ? <GoTable key={gameId} id={gameId} onExit={() => open(null)} onNew={(g) => open(g.id)} />
    : <Lobby backHref={backHref} onOpen={open} />;
}

// ------------------------------------------------------------------ lobby

function Lobby({ backHref, onOpen }: { backHref: string | null; onOpen: (id: string) => void }) {
  const [games, setGames] = useState(goStore.list);
  const [black, setBlack] = useState("");
  const [white, setWhite] = useState("");
  const [size, setSize] = useState<GoSize>(9);
  const [handicap, setHandicap] = useState(0);

  const start = () => {
    const g = newGoGame({ blackName: black, whiteName: white, size, handicap: Math.min(handicap, MAX_HANDICAP[size]) });
    goStore.save(g);
    onOpen(g.id);
  };

  return (
    <div class="page offline-lobby">
      {backHref && <a class="back" href={backHref}>&larr; Games</a>}
      <h1 class="title">Offline Go</h1>
      <p class="muted">Two people taking turns on this device, no internet needed. Games are saved on this device only.</p>
      {!navigator.onLine && <p class="offline-pill">You're offline. Everything here still works.</p>}

      <section class="card">
        <h2>New game</h2>
        <div class="names">
          <label class="field">Black (moves first)<input value={black} placeholder="e.g. Aditi" maxLength={20} onInput={(e) => setBlack((e.target as HTMLInputElement).value)} /></label>
          <label class="field">White<input value={white} placeholder="e.g. Aravind" maxLength={20} onInput={(e) => setWhite((e.target as HTMLInputElement).value)} /></label>
        </div>
        <p class="muted small">Board size</p>
        <div class="pick">
          {([9, 13] as const).map((n) => (
            <label key={n} class={`chip ${size === n ? "on" : ""}`}>
              <input type="radio" name="size" checked={size === n} onChange={() => setSize(n)} />{n}&times;{n}{n === 9 ? " (quick)" : ""}
            </label>
          ))}
        </div>
        <label class="field small-field">Handicap stones for Black
          <select value={handicap} onChange={(e) => setHandicap(Number((e.target as HTMLSelectElement).value))}>
            <option value={0}>None (even game)</option>
            {Array.from({ length: MAX_HANDICAP[size] - 1 }, (_, i) => i + 2).map((h) => <option key={h} value={h}>{h} stones</option>)}
          </select>
        </label>
        <button class="btn primary wide" onClick={start}>Start game</button>
      </section>

      {games.length > 0 && (
        <section>
          <h2 class="section-title">Saved on this device</h2>
          <ul class="games">
            {games.map((g) => {
              const s = g.state;
              const status = s.phase === "finished" ? describeGoEnd(s) : s.phase === "scoring" ? "Counting the score" : `${playerOf(s, turnOf(s)).name} to move`;
              return (
                <li key={g.id} class="game-card offline-card">
                  <button class="offline-open" onClick={() => onOpen(g.id)}>
                    <span class="gc-title">{s.black.name} vs {s.white.name} <span class="muted small">&middot; {s.size}&times;{s.size}</span></span>
                    <span class="gc-last muted small">{status} &middot; move {s.moves.length + 1} &middot; {when(g.updatedAt)}</span>
                  </button>
                  <button class="link-btn small danger" onClick={() => {
                    if (confirm("Delete this saved game?")) { goStore.remove(g.id); setGames(goStore.list()); }
                  }}>Delete</button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ game

function GoTable({ id, onExit, onNew }: { id: string; onExit: () => void; onNew: (g: LocalGo) => void }) {
  const [game, setGame] = useState<LocalGo>(() => goStore.get(id)!);
  const [pending, setPending] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmMoves, setConfirmMoves] = useState(() => readBool(CONFIRM_KEY, true));
  const [hints, setHints] = useState(() => readBool(HINTS_KEY, false));
  const [, force] = useState(0);
  const howTo = useHowTo("go");

  const s = game.state;
  const n = s.size;
  const board = currentBoard(s);
  const turn = turnOf(s);
  const playing = s.phase === "play";
  const scoring = s.phase === "scoring";
  const name = (c: GoColor) => playerOf(s, c).name;

  const commit = () => { goStore.save(game); setPending(null); force((x) => x + 1); };
  const run = (f: () => void) => {
    try { f(); setMessage(null); commit(); } catch (e) { setMessage((e as Error).message); setPending(null); }
  };

  const shownBoard = useMemo(() => {
    if (pending === null) return board;
    const r = tryPlace(board, n, turn, pending);
    return "board" in r ? r.board : board;
  }, [board, pending, n, turn]);
  const lastPoint = pending ?? (s.moves.length ? s.moves[s.moves.length - 1].point : null);
  const score = useMemo(() => (scoring || s.phase === "finished" ? scoreGame(s) : null), [s, scoring, s.dead.length, s.moves.length]);
  const territory = useMemo(() => {
    const m = new Map<number, GoColor>();
    if (score && scoring) {
      score.blackTerritory.forEach((p) => m.set(p, "b"));
      score.whiteTerritory.forEach((p) => m.set(p, "w"));
    }
    return m;
  }, [score, scoring]);
  const dead = new Set(scoring ? s.dead : []);
  const danger = hints && playing ? groupsInAtari(shownBoard, n, turn) : undefined;
  const chances = hints && playing && pending === null ? groupsInAtari(shownBoard, n, other(turn)) : undefined;

  const onPoint = (p: number) => {
    if (scoring) {
      if (board[p] !== ".") run(() => markDead(game, p));
      return;
    }
    if (!playing) return;
    if (pending === p) { run(() => playPoint(game, p)); return; }
    const res = tryPlace(board, n, turn, p);
    if ("error" in res) { setMessage(res.error); setPending(null); return; }
    if (s.boards.includes(res.board)) { setMessage("Ko: that would repeat an earlier position. Play elsewhere first."); setPending(null); return; }
    setMessage(null);
    if (confirmMoves) setPending(p);
    else run(() => playPoint(game, p));
  };

  const banner = s.phase === "finished"
    ? describeGoEnd(s)
    : scoring ? "Both passed: count the score."
    : `${name(turn)} to move (${turn === "b" ? "black" : "white"})${s.moves.at(-1)?.point === null && s.moves.length ? `. ${name(other(turn))} passed.` : ""}`;
  const pendingWarn = pending !== null && hints && groupAt(shownBoard, n, pending).liberties.size === 1;

  const PlayerBar = ({ c }: { c: GoColor }) => (
    <div class={`cplayer ${playing && turn === c ? "to-move" : ""}`}>
      <span class={`gstone-icon ${c}`} aria-hidden="true" />
      <span class="cname">{name(c)}</span>
      <span class="muted small">captured {s.prisoners[c]}{c === "w" ? ` · komi ${s.komi}` : ""}</span>
      {playing && turn === c && <span class="cturn">To move</span>}
    </div>
  );

  return (
    <div class="offline-game offline-go">
      <header class="game-top">
        <button class="back link-btn" onClick={onExit}>&larr; Saved games</button>
        <span class="top-right">
          <span class="muted small">Go {n}&times;{n} &middot; move {s.moves.length + 1}</span>
          <HowToButton onClick={howTo.show} />
        </span>
      </header>
      {howTo.open && <HowToPanel k="go" title="Go" onClose={howTo.close}><GoHowTo /></HowToPanel>}
      <div class={`banner ${s.phase === "finished" ? "done" : "mine"}`} aria-live="polite"><strong>{banner}</strong></div>

      <div class="offline-board">
        <GoBoard class="offline-2d" size={n} board={shownBoard} lastPoint={lastPoint} pending={pending} dead={dead}
          territory={territory} danger={danger} chances={chances} onPoint={onPoint} />
      </div>

      <div class="offline-controls">
        <PlayerBar c="b" />
        <PlayerBar c="w" />

        {scoring ? (
          <>
            {score && (
              <p class="score-line">
                Black <b>{score.black}</b> &middot; White <b>{score.white}</b> <span class="muted small">(incl. {s.komi} komi)</span>
                {" "}&rarr; {score.black > score.white ? `${name("b")} leads by ${score.black - score.white}` : `${name("w")} leads by ${score.white - score.black}`}
              </p>
            )}
            <p class="hint">Tap any dead groups to mark them (tap again to undo). Small squares show whose area each point is. When you both agree, finish.</p>
            <div class="row">
              <button class="btn" onClick={() => run(() => resume(game))}>Keep playing</button>
              <button class="btn primary" onClick={() => run(() => acceptBoth(game))}>We agree: finish</button>
            </div>
          </>
        ) : pending !== null ? (
          <>
            {pendingWarn && <p class="hint bad">Careful: this stone could be captured on the next move.</p>}
            <div class="row">
              <button class="btn" onClick={() => setPending(null)}>Cancel</button>
              <button class="btn primary" onClick={() => run(() => playPoint(game, pending))}>Play {pointName(n, pending)}</button>
            </div>
          </>
        ) : playing ? (
          <p class="hint">Tap a point to place a stone.{confirmMoves ? " Tap it again (or Play) to confirm." : ""}</p>
        ) : null}
        {hints && playing && ((danger?.size ?? 0) > 0 || (chances?.size ?? 0) > 0) && (
          <p class="hint">
            {(danger?.size ?? 0) > 0 && <span class="bad">Red rings: {name(turn)}'s stones that could be captured next move. </span>}
            {(chances?.size ?? 0) > 0 && <span class="good">Green rings: stones {name(turn)} could capture now.</span>}
          </p>
        )}
        {message && <p class="msg error" role="status">{message}</p>}

        <div class="row">
          <button class="btn primary" disabled={!canUndo(game)} onClick={() => run(() => undo(game))}>Undo</button>
          {playing && (
            <button class="btn" onClick={() => {
              if (confirm(`${name(turn)} passes? If ${name(other(turn))} passes too, the game is counted.`)) run(() => passTurn(game));
            }}>Pass</button>
          )}
          {s.phase !== "finished" && (
            <button class="btn" onClick={() => {
              if (confirm(`${name(turn)} resigns? (${name(other(turn))} wins.)`)) run(() => resignAs(game, turn));
            }}>Resign</button>
          )}
          <button class="btn" onClick={() => {
            const g = newGoGame({ blackName: s.black.name, whiteName: s.white.name, size: s.size, handicap: s.handicap });
            goStore.save(g); setGame(g); setPending(null); setMessage(null); onNew(g);
          }}>New game</button>
        </div>

        <div class="movelist go-moves" aria-label="Moves">
          {s.moves.length === 0 && <span class="muted small">No moves yet.{s.handicap ? ` Black has ${s.handicap} handicap stones; White moves first.` : ""}</span>}
          {s.moves.map((m, i) => (
            <span key={i} class="mv">
              <span class="mnum">{i + 1}.</span> <span class={`gstone-icon small ${m.color}`} aria-label={m.color === "b" ? "Black" : "White"} /> {m.point === null ? "pass" : pointName(n, m.point)}
            </span>
          ))}
        </div>

        {s.phase !== "finished" && (
          <>
            <label class="setting">
              <input type="checkbox" checked={confirmMoves} onChange={(e) => {
                const v = (e.target as HTMLInputElement).checked; setConfirmMoves(v); writeBool(CONFIRM_KEY, v); setPending(null);
              }} />
              Confirm each move (tap twice)
            </label>
            <label class="setting">
              <input type="checkbox" checked={hints} onChange={(e) => {
                const v = (e.target as HTMLInputElement).checked; setHints(v); writeBool(HINTS_KEY, v);
              }} />
              Beginner hints (show stones that can be captured)
            </label>
          </>
        )}
      </div>
    </div>
  );
}
