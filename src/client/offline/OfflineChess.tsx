import { Chess, type Square } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { describeChessEnd, type Color } from "../../shared/chess";
import { getEngine, levelOptions } from "../engine";
import { Captured } from "../Captured";
import { Board3D, type ViewPreset } from "./Board3D";
import {
  agreeDraw, canUndo, currentFen, deleteGame, getGame, isComputersTurn, listGames, newGame, playMove,
  resignGame, saveGame, turnOf, undo, type LocalGame, type Mode,
} from "./localGames";

const FILES = "abcdefgh";
const DIM_KEY = "swb-offline-dim";

function readDim(): "3d" | "2d" {
  try { return localStorage.getItem(DIM_KEY) === "2d" ? "2d" : "3d"; } catch { return "3d"; }
}

function when(ts: number) {
  const d = new Date(ts);
  return d.toLocaleDateString([], { day: "numeric", month: "short" }) + ", " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function OfflineChess({ backHref }: { backHref: string | null }) {
  const [gameId, setGameId] = useState<string | null>(() => new URLSearchParams(location.search).get("game"));
  const open = (id: string | null) => {
    setGameId(id);
    const u = new URL(location.href);
    if (id) u.searchParams.set("game", id); else u.searchParams.delete("game");
    history.replaceState(null, "", u.toString());
  };
  return gameId && getGame(gameId)
    ? <OfflineGame key={gameId} id={gameId} onExit={() => open(null)} onNew={(g) => open(g.id)} />
    : <Lobby backHref={backHref} onOpen={(id) => open(id)} />;
}

// ------------------------------------------------------------------ lobby

function Lobby({ backHref, onOpen }: { backHref: string | null; onOpen: (id: string) => void }) {
  const [games, setGames] = useState(listGames);
  const [mode, setMode] = useState<Mode>("pvp");
  const [white, setWhite] = useState("");
  const [black, setBlack] = useState("");
  const [level, setLevel] = useState(3);
  const [humanColor, setHumanColor] = useState<Color>("w");
  const online = navigator.onLine;

  const start = () => {
    const g = newGame({ mode, whiteName: white, blackName: black, cpuLevel: level, humanColor });
    saveGame(g);
    onOpen(g.id);
  };

  return (
    <div class="page offline-lobby">
      {backHref && <a class="back" href={backHref}>&larr; Games</a>}
      <h1 class="title">Offline chess</h1>
      <p class="muted">Play on this device with no internet: two people taking turns, or against the computer. Games are saved on this device only.</p>
      {!online && <p class="offline-pill">You're offline. Everything here still works.</p>}

      <section class="card">
        <h2>New game</h2>
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={mode === "pvp"} class={`tab ${mode === "pvp" ? "on" : ""}`} onClick={() => setMode("pvp")}>Two players</button>
          <button role="tab" aria-selected={mode === "cpu"} class={`tab ${mode === "cpu" ? "on" : ""}`} onClick={() => setMode("cpu")}>Against the computer</button>
        </div>
        {mode === "pvp" ? (
          <div class="names">
            <label class="field">White (ivory)<input value={white} placeholder="e.g. Aravind" maxLength={20} onInput={(e) => setWhite((e.target as HTMLInputElement).value)} /></label>
            <label class="field">Black (rosewood)<input value={black} placeholder="e.g. Aditi" maxLength={20} onInput={(e) => setBlack((e.target as HTMLInputElement).value)} /></label>
          </div>
        ) : (
          <>
            <label class="field">Your name<input value={humanColor === "w" ? white : black} placeholder="e.g. Aditi" maxLength={20}
              onInput={(e) => { const v = (e.target as HTMLInputElement).value; if (humanColor === "w") setWhite(v); else setBlack(v); }} /></label>
            <p class="muted small">You play</p>
            <div class="pick">
              {([["w", "White (ivory)"], ["b", "Black (rosewood)"]] as const).map(([c, label]) => (
                <label key={c} class={`chip ${humanColor === c ? "on" : ""}`}>
                  <input type="radio" name="hc" checked={humanColor === c} onChange={() => setHumanColor(c)} />{label}
                </label>
              ))}
            </div>
            <label class="field small-field">Computer level: {level} {level <= 2 ? "(gentle)" : level >= 7 ? "(very strong)" : ""}
              <input type="range" min={1} max={8} value={level} onInput={(e) => setLevel(Number((e.target as HTMLInputElement).value))} />
            </label>
          </>
        )}
        <button class="btn primary wide" onClick={start}>Start game</button>
      </section>

      {games.length > 0 && (
        <section>
          <h2 class="section-title">Saved on this device</h2>
          <ul class="games">
            {games.map((g) => {
              const s = g.state;
              const status = s.status === "finished" ? describeChessEnd(s) : `${(turnOf(s) === "w" ? s.white : s.black).name} to move`;
              return (
                <li key={g.id} class="game-card offline-card">
                  <button class="offline-open" onClick={() => onOpen(g.id)}>
                    <span class="gc-title">{s.white.name} vs {s.black.name}</span>
                    <span class="gc-last muted small">{status} &middot; move {Math.floor(s.moves.length / 2) + 1} &middot; {when(g.updatedAt)}</span>
                  </button>
                  <button class="link-btn small danger" onClick={() => {
                    if (confirm("Delete this saved game?")) { deleteGame(g.id); setGames(listGames()); }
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

function OfflineGame({ id, onExit, onNew }: { id: string; onExit: () => void; onNew: (g: LocalGame) => void }) {
  const [game, setGame] = useState<LocalGame>(() => getGame(id)!);
  const [selected, setSelected] = useState<Square | null>(null);
  const [promo, setPromo] = useState<{ from: Square; to: Square } | null>(null);
  const [dim, setDim] = useState<"3d" | "2d">(readDim);
  const [view, setView] = useState<ViewPreset>(() => (game.mode === "cpu" ? (game.humanColor === "b" ? "black" : "white") : "side"));
  const [viewNonce, setViewNonce] = useState(0);
  const [thinking, setThinking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [, force] = useState(0);
  const cpuBusy = useRef(false);

  const s = game.state;
  const fen = currentFen(s);
  const position = useMemo(() => new Chess(fen), [fen]);
  const turn = turnOf(s);
  const active = s.status === "active";
  const humanTurn = active && !isComputersTurn(game);
  const lastMove = s.moves.length ? s.moves[s.moves.length - 1].uci : null;

  const commit = useCallback(() => { saveGame(game); force((n) => n + 1); }, [game]);

  const legal = useMemo(() => {
    if (!selected || !humanTurn) return new Map<string, boolean>();
    return new Map(position.moves({ square: selected, verbose: true }).map((m) => [m.to, !!m.captured]));
  }, [position, selected, humanTurn]);

  const checkSquare = useMemo(() => {
    if (!position.inCheck()) return null;
    for (const row of position.board()) for (const p of row) if (p && p.type === "k" && p.color === position.turn()) return p.square;
    return null;
  }, [position]);

  const move = (from: Square, to: Square, promotion?: string) => {
    try {
      playMove(game, from + to + (promotion ?? ""));
      setSelected(null);
      setMessage(null);
      commit();
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  const onSquare = (sq: Square) => {
    if (!humanTurn) return;
    if (selected && legal.has(sq)) {
      const p = position.get(selected);
      if (p?.type === "p" && (sq[1] === "8" || sq[1] === "1")) { setPromo({ from: selected, to: sq }); return; }
      move(selected, sq);
      return;
    }
    const p = position.get(sq);
    setSelected(p && p.color === turn ? (selected === sq ? null : sq) : null);
  };

  // Computer's turn
  useEffect(() => {
    if (!isComputersTurn(game) || cpuBusy.current) return;
    cpuBusy.current = true;
    setThinking(true);
    const started = Date.now();
    getEngine().search(fen, levelOptions(game.cpuLevel ?? 3))
      .then(async (r) => {
        await new Promise((res) => setTimeout(res, Math.max(0, 600 - (Date.now() - started))));
        if (r.best && currentFen(game.state) === fen) { playMove(game, r.best); commit(); }
      })
      .catch(() => setMessage("The computer couldn't start on this device."))
      .finally(() => { cpuBusy.current = false; setThinking(false); });
  }, [fen, game]);

  const players = (c: Color) => (c === "w" ? s.white : s.black).name;
  const banner = !active
    ? describeChessEnd(s)
    : thinking ? "The computer is thinking..."
    : `${players(turn)} to move (${turn === "w" ? "ivory" : "rosewood"})${position.inCheck() ? ": check!" : ""}`;

  const setPreset = (v: ViewPreset) => { setView(v); setViewNonce((n) => n + 1); };
  const switchDim = () => {
    const d = dim === "3d" ? "2d" : "3d";
    setDim(d);
    try { localStorage.setItem(DIM_KEY, d); } catch { /* ignore */ }
  };

  return (
    <div class="offline-game">
      <header class="game-top">
        <button class="back link-btn" onClick={onExit}>&larr; Saved games</button>
        <span class="muted small">{players("w")} vs {players("b")}</span>
      </header>
      <div class={`banner ${active ? (thinking ? "waiting" : "mine") : "done"}`} aria-live="polite"><strong>{banner}</strong></div>

      <div class="offline-board">
        {dim === "3d"
          ? <Board3D fen={fen} lastMove={lastMove} selected={selected} targets={legal} checkSquare={checkSquare} view={view} viewNonce={viewNonce} onSquare={onSquare} />
          : <Board2D position={position} flipped={view === "black"} lastMove={lastMove} selected={selected} targets={legal} checkSquare={checkSquare} onSquare={onSquare} />}
      </div>

      <div class="offline-controls">
        <div class="taken">
          {(["w", "b"] as const).map((c) => (
            <div key={c} class="taken-row">
              <span class={`cdot ${c}`} aria-hidden="true" />
              <span><b>{players(c)}</b> <span class="muted small">took</span></span>
              <Captured fens={s.fens} by={c} />
            </div>
          ))}
        </div>
        <div class="row">
          <button class="btn primary" disabled={!canUndo(game) || thinking} onClick={() => { undo(game); setSelected(null); commit(); }}>Undo</button>
          <button class="btn" onClick={switchDim}>{dim === "3d" ? "Flat board" : "3D board"}</button>
        </div>
        <div class="row view-row">
          <span class="muted small">View:</span>
          {dim === "3d" && <button class={`btn ${view === "side" ? "on" : ""}`} onClick={() => setPreset("side")}>Side</button>}
          <button class={`btn ${view === "white" ? "on" : ""}`} onClick={() => setPreset("white")}>White's side</button>
          <button class={`btn ${view === "black" ? "on" : ""}`} onClick={() => setPreset("black")}>Black's side</button>
        </div>
        {dim === "3d" && <p class="muted small">Drag to turn the board, pinch to zoom, tap a piece then a square to move.</p>}
        {message && <p class="msg error">{message}</p>}
        <div class="row">
          {active && game.mode === "pvp" && <button class="btn" onClick={() => { if (confirm("Agree to a draw?")) { agreeDraw(game); commit(); } }}>Draw</button>}
          {active && (
            <button class="btn" onClick={() => {
              const who = game.mode === "cpu" ? game.humanColor! : turn;
              if (confirm(`${players(who)} resigns?`)) { resignGame(game, who); commit(); }
            }}>Resign</button>
          )}
          <button class="btn" onClick={() => {
            const g = newGame({ mode: game.mode, whiteName: game.mode === "pvp" ? s.white.name : (game.humanColor === "w" ? s.white.name : ""),
              blackName: game.mode === "pvp" ? s.black.name : (game.humanColor === "b" ? s.black.name : ""), cpuLevel: game.cpuLevel, humanColor: game.humanColor });
            saveGame(g); setGame(g); setSelected(null); onNew(g);
          }}>New game</button>
        </div>
        <div class="movelist">
          {s.moves.length === 0 && <span class="muted small">No moves yet.</span>}
          {Array.from({ length: Math.ceil(s.moves.length / 2) }, (_, i) => (
            <div class="mrow" key={i}>
              <span class="mnum">{i + 1}.</span>
              <span class="mv">{s.moves[i * 2]?.san}</span>
              <span class="mv">{s.moves[i * 2 + 1]?.san ?? ""}</span>
            </div>
          ))}
        </div>
      </div>

      {promo && (
        <div class="modal-back" onClick={() => setPromo(null)}>
          <div class="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Promote pawn to">
            <h3>Promote your pawn to</h3>
            <div class="promo-grid">
              {["q", "r", "b", "n"].map((t) => (
                <button key={t} class="btn promo" onClick={() => { move(promo.from, promo.to, t); setPromo(null); }}>
                  <img src={`/pieces/${turn}${t.toUpperCase()}.svg`} alt={t} />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Board2D({ position, flipped, lastMove, selected, targets, checkSquare, onSquare }: {
  position: Chess; flipped: boolean; lastMove: string | null; selected: Square | null;
  targets: Map<string, boolean>; checkSquare: string | null; onSquare: (sq: Square) => void;
}) {
  const ranks = flipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  const files = flipped ? FILES.split("").reverse() : FILES.split("");
  const hl = new Set(lastMove ? [lastMove.slice(0, 2), lastMove.slice(2, 4)] : []);
  return (
    <div class="cboard offline-2d" role="grid" aria-label="Chess board">
      {ranks.map((r, ri) => files.map((f, fi) => {
        const sq = `${f}${r}` as Square;
        const p = position.get(sq);
        const dark = (FILES.indexOf(f) + r) % 2 === 1;
        const t = targets.get(sq);
        const cls = ["sq", dark ? "dark" : "light", hl.has(sq) ? "last" : "", selected === sq ? "sel" : "", checkSquare === sq ? "check" : "",
          t !== undefined ? (t ? "target capture" : "target") : ""].join(" ");
        return (
          <button key={sq} class={cls} onClick={() => onSquare(sq)} aria-label={sq}>
            {p && <img class="piece" src={`/pieces/${p.color}${p.type.toUpperCase()}.svg`} alt="" draggable={false} />}
            {fi === 0 && <span class="coord rank">{r}</span>}
            {ri === 7 && <span class="coord file">{f}</span>}
          </button>
        );
      }))}
    </div>
  );
}
