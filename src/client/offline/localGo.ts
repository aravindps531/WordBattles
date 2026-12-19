/**
 * Offline Go games on one device (two people taking turns), saved in localStorage.
 * Uses the same rules engine as online Go.
 */
import {
  acceptScore, createGoGame, currentBoard, other, pass, playStone, resign, resumePlay, toggleDead, turnOf,
  type GoColor, type GoSize, type GoState,
} from "../../shared/go";
import { makeStore, newId, type Stored } from "./localStore";

export interface LocalGo extends Stored { state: GoState }

export const goStore = makeStore<LocalGo>("swb-offline-go-v1");

export function newGoGame(opts: { blackName: string; whiteName: string; size: GoSize; handicap: number }): LocalGo {
  const now = Date.now();
  const black = { id: "local-b", name: opts.blackName.trim() || "Black" };
  const white = { id: "local-w", name: opts.whiteName.trim() || "White" };
  return { id: newId(), state: createGoGame(black, white, opts.size, opts.handicap), createdAt: now, updatedAt: now };
}

/** Places a stone for whoever's turn it is. Throws GoError if illegal. */
export function playPoint(g: LocalGo, p: number) { playStone(g.state, turnOf(g.state), p); }

export function passTurn(g: LocalGo) { pass(g.state, turnOf(g.state)); }

export function resignAs(g: LocalGo, color: GoColor) { resign(g.state, color); }

export function markDead(g: LocalGo, p: number) { toggleDead(g.state, p); }

/** Both players are at the same device, so one tap accepts for both. */
export function acceptBoth(g: LocalGo) {
  acceptScore(g.state, "b");
  acceptScore(g.state, "w");
}

export function resume(g: LocalGo) { resumePlay(g.state, turnOf(g.state)); }

export function canUndo(g: LocalGo): boolean {
  return g.state.moves.length > 0 || g.state.result?.reason === "resigned";
}

/**
 * Takes back the last move. After a resignation, takes back the resignation.
 * During or after counting, takes back the second pass and returns to play.
 */
export function undo(g: LocalGo) {
  const s = g.state;
  if (!canUndo(g)) return;
  s.takeback = null;
  if (s.result?.reason === "resigned") {
    delete s.result;
    s.phase = "play";
    return;
  }
  delete s.result;
  s.phase = "play";
  s.dead = [];
  s.accepted = [];
  const m = s.moves.pop()!;
  s.boards.pop();
  s.prisoners[m.color] -= m.captured;
}

export { currentBoard, other, turnOf };
