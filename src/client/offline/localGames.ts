/**
 * Offline chess games, stored only on this device (localStorage).
 * Uses the same rules engine as online chess.
 */
import {
  applyChessMove, createChessGame, currentFen, other, turnOf, type ChessState, type Color,
} from "../../shared/chess";

export type Mode = "pvp" | "cpu";

export interface LocalGame {
  id: string;
  mode: Mode;
  cpuLevel?: number;       // 1..8 when mode = cpu
  humanColor?: Color;      // when mode = cpu
  state: ChessState;
  createdAt: number;
  updatedAt: number;
}

const KEY = "swb-offline-chess-v1";

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
let store: Store = {
  getItem: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage full or blocked */ } },
};
/** For tests. */
export function useStore(s: Store) { store = s; }

export function listGames(): LocalGame[] {
  try {
    const raw = store.getItem(KEY);
    const games = raw ? (JSON.parse(raw) as LocalGame[]) : [];
    return games.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

function writeAll(games: LocalGame[]) {
  store.setItem(KEY, JSON.stringify(games));
}

export function saveGame(g: LocalGame) {
  g.updatedAt = Date.now();
  writeAll([g, ...listGames().filter((x) => x.id !== g.id)]);
}

export function deleteGame(id: string) {
  writeAll(listGames().filter((x) => x.id !== id));
}

export function getGame(id: string): LocalGame | null {
  return listGames().find((g) => g.id === id) ?? null;
}

export function newGame(opts: { mode: Mode; whiteName: string; blackName: string; cpuLevel?: number; humanColor?: Color }): LocalGame {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const cpuSide = (level: number) => ({ cpu: level, name: `Computer (level ${level})` });
  const human = (name: string, c: Color) => ({ id: `local-${c}`, name: name.trim() || (c === "w" ? "White" : "Black") });
  let white, black;
  if (opts.mode === "cpu") {
    const level = Math.min(8, Math.max(1, opts.cpuLevel ?? 3));
    const hc = opts.humanColor ?? "w";
    white = hc === "w" ? human(opts.whiteName, "w") : cpuSide(level);
    black = hc === "b" ? human(opts.blackName, "b") : cpuSide(level);
  } else {
    white = human(opts.whiteName, "w");
    black = human(opts.blackName, "b");
  }
  const now = Date.now();
  return {
    id, mode: opts.mode, cpuLevel: opts.mode === "cpu" ? Math.min(8, Math.max(1, opts.cpuLevel ?? 3)) : undefined,
    humanColor: opts.mode === "cpu" ? (opts.humanColor ?? "w") : undefined,
    state: createChessGame(white, black), createdAt: now, updatedAt: now,
  };
}

/** Plays a move for whoever's turn it is. Throws ChessError if illegal. */
export function playMove(g: LocalGame, uci: string) {
  applyChessMove(g.state, turnOf(g.state), uci);
}

export function isComputersTurn(g: LocalGame): boolean {
  return g.mode === "cpu" && g.state.status === "active" && turnOf(g.state) !== g.humanColor;
}

export function canUndo(g: LocalGame): boolean {
  if (g.state.moves.length === 0) return false;
  // Against the computer there must be one of the human's moves to take back.
  if (g.mode === "cpu") {
    const firstHumanPly = g.humanColor === "w" ? 0 : 1;
    return g.state.moves.length > firstHumanPly;
  }
  return true;
}

/**
 * Takes back the last move. Against the computer, takes back the computer's reply too,
 * so it's the human's turn again. Works after the game has ended (undoes the final move).
 */
export function undo(g: LocalGame) {
  if (!canUndo(g)) return;
  const pop = () => { g.state.moves.pop(); g.state.fens.pop(); };
  pop();
  if (g.mode === "cpu") {
    while (g.state.moves.length && turnOf(g.state) !== g.humanColor) pop();
  }
  g.state.status = "active";
  delete g.state.result;
  delete g.state.reason;
  g.state.drawOffer = null;
  g.state.takeback = null;
}

export function resignGame(g: LocalGame, color: Color) {
  if (g.state.status !== "active") return;
  g.state.status = "finished";
  g.state.result = color === "w" ? "0-1" : "1-0";
  g.state.reason = "resigned";
}

export function agreeDraw(g: LocalGame) {
  if (g.state.status !== "active") return;
  g.state.status = "finished";
  g.state.result = "1/2-1/2";
  g.state.reason = "agreed";
}

export { currentFen, other, turnOf };
