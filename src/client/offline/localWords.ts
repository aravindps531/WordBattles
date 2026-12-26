/**
 * Offline Word Battles (standard and Mega) on one device, passed between 2 to 4 players.
 * Uses the same rules engine as online games; words are checked against the
 * word list saved on the device.
 */
import type { Variant } from "../../shared/constants";
import {
  applyCard, applyExchange, applyPass, applyPlay, applyResign, createGame, type CardPlay, type GameState, type PlacedTile, type Rng,
} from "../../shared/engine";
import { makeStore, newId, type Stored } from "./localStore";

export interface LocalWords extends Stored {
  state: GameState;
  /** The game as it was before the last move, so it can be undone (one step). */
  prev?: GameState;
  /** Cover the rack between turns so players don't see each other's tiles. */
  hideRacks: boolean;
}

export const wordsStore = makeStore<LocalWords>("swb-offline-words-v1");

const rng: Rng = (n) => Math.floor(Math.random() * n);
const clone = (s: GameState): GameState => JSON.parse(JSON.stringify(s));

export function newWordsGame(opts: { names: string[]; variant: Variant; hideRacks: boolean }, random: Rng = rng): LocalWords {
  const players = opts.names.map((n, i) => ({ id: `p${i}`, name: n.trim() || `Player ${i + 1}` }));
  const now = Date.now();
  return { id: newId(), state: createGame(players, random, opts.variant), hideRacks: opts.hideRacks, createdAt: now, updatedAt: now };
}

/** Runs a move; keeps the previous position for undo only if the move succeeded. */
function withUndo(g: LocalWords, f: () => void) {
  const snap = clone(g.state);
  f();
  g.prev = snap;
}

/** Plays tiles for whoever's turn it is. Throws MoveError for illegal moves or invalid words. */
export function playTiles(g: LocalWords, tiles: PlacedTile[], isWord: (w: string) => boolean) {
  withUndo(g, () => applyPlay(g.state, g.state.turn, tiles, { isWord }));
}

export function swapTiles(g: LocalWords, letters: string[], random: Rng = rng) {
  withUndo(g, () => applyExchange(g.state, g.state.turn, letters, random));
}

/** Uses a wildcard (Mega Wild). The player still has their turn afterwards. */
export function useCard(g: LocalWords, play: CardPlay, isWord: (w: string) => boolean, random: Rng = rng) {
  withUndo(g, () => applyCard(g.state, g.state.turn, play, { isWord, rng: random }));
}

export function passTurn(g: LocalWords) {
  withUndo(g, () => applyPass(g.state, g.state.turn));
}

/** The player whose turn it is leaves the game. */
export function leave(g: LocalWords) {
  withUndo(g, () => applyResign(g.state, g.state.turn));
}

export const canUndo = (g: LocalWords) => !!g.prev;

export function undo(g: LocalWords) {
  if (!g.prev) return;
  g.state = g.prev;
  delete g.prev;
}
