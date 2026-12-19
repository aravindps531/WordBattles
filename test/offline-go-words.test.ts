import { beforeEach, describe, expect, it } from "vitest";
import { Dictionary } from "../src/shared/dictionary";
import {
  acceptBoth, canUndo as goCanUndo, currentBoard, goStore, markDead, newGoGame, passTurn as goPass, playPoint,
  resignAs, resume, turnOf, undo as goUndo,
} from "../src/client/offline/localGo";
import {
  canUndo, leave, newWordsGame, passTurn, playTiles, swapTiles, undo, wordsStore,
} from "../src/client/offline/localWords";

const mem = new Map<string, string>();
const kv = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
goStore.useKV(kv);
wordsStore.useKV(kv);
beforeEach(() => mem.clear());

describe("offline Go on one device", () => {
  it("players alternate, captures count, and the game is saved", () => {
    const g = newGoGame({ blackName: "Aditi", whiteName: "", size: 9, handicap: 0 });
    expect(g.state.white.name).toBe("White");
    // Black surrounds a white stone at the corner (0) and captures it.
    playPoint(g, 1);   // B
    playPoint(g, 0);   // W in the corner
    playPoint(g, 9);   // B captures
    expect(currentBoard(g.state)[0]).toBe(".");
    expect(g.state.prisoners.b).toBe(1);
    expect(turnOf(g.state)).toBe("w");
    goStore.save(g);
    expect(goStore.get(g.id)!.state.moves).toHaveLength(3);
    expect(() => playPoint(g, 1)).toThrow(); // occupied
  });

  it("undo takes back a capture and gives the stones back", () => {
    const g = newGoGame({ blackName: "B", whiteName: "W", size: 9, handicap: 0 });
    for (const p of [1, 0, 9]) playPoint(g, p);
    goUndo(g);
    expect(currentBoard(g.state)[0]).toBe("w");
    expect(g.state.prisoners.b).toBe(0);
    expect(turnOf(g.state)).toBe("b");
  });

  it("two passes start counting; dead stones, agreement, and undo back into play", () => {
    const g = newGoGame({ blackName: "B", whiteName: "W", size: 9, handicap: 0 });
    playPoint(g, 40); // B centre
    playPoint(g, 0);  // W corner (will be marked dead)
    goPass(g); goPass(g);
    expect(g.state.phase).toBe("scoring");
    markDead(g, 0);
    acceptBoth(g);
    expect(g.state.phase).toBe("finished");
    expect(g.state.result?.winner).toBe("b"); // 81 points vs 7.5 komi
    expect(goCanUndo(g)).toBe(true);
    goUndo(g);
    expect(g.state.phase).toBe("play");
    expect(g.state.result).toBeUndefined();
    expect(g.state.moves).toHaveLength(3);
  });

  it("keep playing after counting, and undo a resignation", () => {
    const g = newGoGame({ blackName: "B", whiteName: "W", size: 13, handicap: 3 });
    expect(turnOf(g.state)).toBe("w"); // handicap: White first
    goPass(g); goPass(g);
    resume(g);
    expect(g.state.phase).toBe("play");
    resignAs(g, turnOf(g.state));
    expect(g.state.phase).toBe("finished");
    goUndo(g);
    expect(g.state.phase).toBe("play");
    expect(g.state.result).toBeUndefined();
  });
});

// A tiny word list for the tests.
const dict = new Dictionary(["AT", "CAT", "TA"].join("\n"));
const isWord = (w: string) => dict.has(w);

/** Puts specific tiles on the current player's rack (the bag is random). */
function giveRack(g: ReturnType<typeof newWordsGame>, letters: string[]) {
  g.state.racks[g.state.turn] = [...letters];
}

describe("offline Word Battles on one device", () => {
  it("plays a word for whoever's turn it is, then passes the turn", () => {
    const g = newWordsGame({ names: ["PViji", "Anitha", "Aditi"], variant: "standard", hideRacks: true });
    expect(g.state.seats).toHaveLength(3);
    expect(g.state.racks.every((r) => r.length === 7)).toBe(true);
    const first = g.state.turn;
    giveRack(g, ["C", "A", "T", "E", "E", "E", "E"]);
    playTiles(g, [{ r: 7, c: 6, l: "C" }, { r: 7, c: 7, l: "A" }, { r: 7, c: 8, l: "T" }], isWord);
    expect(g.state.board[7][7]?.l).toBe("A");
    expect(g.state.scores[first]).toBeGreaterThan(0);
    expect(g.state.turn).not.toBe(first);
    expect(g.state.racks[first]).toHaveLength(7); // refilled
    wordsStore.save(g);
    expect(wordsStore.get(g.id)!.state.moves).toHaveLength(1);
  });

  it("rejects words not in the list and keeps the turn", () => {
    const g = newWordsGame({ names: ["A", "B"], variant: "standard", hideRacks: false });
    const first = g.state.turn;
    giveRack(g, ["X", "Q", "T", "E", "E", "E", "E"]);
    expect(() => playTiles(g, [{ r: 7, c: 7, l: "X" }, { r: 7, c: 8, l: "Q" }], isWord)).toThrow(/Not a valid word/);
    expect(g.state.turn).toBe(first);
    expect(canUndo(g)).toBe(false);
  });

  it("undo restores the board, scores, rack and bag", () => {
    const g = newWordsGame({ names: ["A", "B"], variant: "standard", hideRacks: true });
    giveRack(g, ["C", "A", "T", "E", "E", "E", "E"]);
    const before = JSON.stringify(g.state);
    playTiles(g, [{ r: 7, c: 6, l: "C" }, { r: 7, c: 7, l: "A" }, { r: 7, c: 8, l: "T" }], isWord);
    expect(canUndo(g)).toBe(true);
    undo(g);
    expect(JSON.stringify(g.state)).toBe(before);
    expect(canUndo(g)).toBe(false);
  });

  it("Mega: 21x21 board, 8 tiles each, swaps and passes", () => {
    const g = newWordsGame({ names: ["A", "B", "C", "D"], variant: "mega", hideRacks: true });
    expect(g.state.board).toHaveLength(21);
    expect(g.state.racks.every((r) => r.length === 8)).toBe(true);
    expect(g.state.bag.length).toBe(225 - 32);
    const t = g.state.turn;
    swapTiles(g, g.state.racks[t].slice(0, 3));
    expect(g.state.racks[t]).toHaveLength(8);
    expect(g.state.bag.length).toBe(225 - 32);
    passTurn(g);
    expect(g.state.scorelessStreak).toBe(2);
  });

  it("a player can leave; the last one left wins", () => {
    const g = newWordsGame({ names: ["A", "B"], variant: "standard", hideRacks: true });
    const stayer = 1 - g.state.turn;
    leave(g);
    expect(g.state.status).toBe("finished");
    expect(g.state.end?.winners).toEqual([stayer]);
    undo(g);
    expect(g.state.status).toBe("active");
  });
});
