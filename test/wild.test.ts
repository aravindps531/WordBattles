import { describe, expect, it } from "vitest";
import { BLANK, WILD_DECK, type WildCard } from "../src/shared/constants";
import { applyCard, applyExchange, applyPass, applyPlay, createGame, rackValue, viewFor, type GameState } from "../src/shared/engine";
import { newWordsGame, undo, useCard } from "../src/client/offline/localWords";

function rng(seed = 5) {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
const words = new Set(["CAT", "CUT", "AT", "CATS"]);
const opts = { isWord: (w: string) => words.has(w), rng: rng(9) };

function game(hand: WildCard[] = [], players = 2): GameState {
  const g = createGame(["a", "b", "c"].slice(0, players).map((id) => ({ id, name: id })), rng(), "wild");
  g.racks[0] = ["C", "A", "T", "S", "E", "E", "E", "Q"];
  g.wild!.hands[0] = [...hand];
  return g;
}
const put = (g: GameState, r: number, c: number, w: string) => [...w].forEach((l, i) => { g.board[r][c + i] = { l }; });
const total = (g: GameState) => g.bag.length + g.racks.flat().length + g.board.flat().filter(Boolean).length;
const CAT = [{ r: 10, c: 9, l: "C" }, { r: 10, c: 10, l: "A" }, { r: 10, c: 11, l: "T" }];

describe("Mega Wild", () => {
  it("deals the 12-card deck onto separate plain squares; ordinary games have none", () => {
    for (let s = 1; s < 60; s++) {
      const g = createGame([{ id: "a", name: "A" }, { id: "b", name: "B" }], rng(s), "wild");
      const m = g.wild!.mystery;
      expect(new Set(m.map((x) => `${x.r},${x.c}`)).size).toBe(12);
      expect(m.map((x) => x.card).sort()).toEqual([...WILD_DECK].sort());
    }
    expect(createGame([{ id: "a", name: "A" }, { id: "b", name: "B" }], rng(), "mega").wild).toBeUndefined();
  });

  it("covering a mystery square gives you its card, up to two; what's hidden stays hidden from others", () => {
    const g = game(["encore"]);
    g.wild!.mystery = [{ r: 10, c: 9, card: "bomb" }, { r: 10, c: 11, card: "thief" }, { r: 3, c: 4, card: "quake" }];
    const m = applyPlay(g, 0, CAT, opts);
    expect(g.wild!.hands[0]).toEqual(["encore", "bomb"]);
    expect(m).toMatchObject({ found: 1, lost: 1 });
    const v = viewFor(g, g.seats[1], "x", 1);
    expect(v.wild).toEqual({ mystery: [{ r: 3, c: 4 }], counts: [2, 0], hand: [], used: false, encore: false });
    expect(JSON.stringify(v)).not.toMatch(/bomb|quake|thief/);
  });

  it("Bomb clears 3x3 back into the bag, keeps scores and the turn, and only one card per turn", () => {
    const g = game(["bomb", "encore"]);
    put(g, 10, 8, "CATS"); g.board[10][9]!.b = true; g.scores = [30, 40];
    g.bag.length = 5;
    const before = total(g);
    const m = applyCard(g, 0, { card: "bomb", r: 10, c: 9 }, opts);
    expect(m.hit!.map((h) => h.l).join("")).toBe("CAT");
    expect(g.board[10][11]).toEqual({ l: "S" });
    expect(g.bag).toContain(BLANK); // the blank goes back as a blank
    expect(total(g)).toBe(before);
    expect(g.scores).toEqual([30, 40]);
    expect(g.turn).toBe(0);
    expect(() => applyCard(g, 0, { card: "encore" }, opts)).toThrow(/one card per turn/);
    applyPass(g, 0);
    expect(g.wild!.used).toBe(false);
  });

  it("Bomb on empty squares, cards you don't hold, and other people's turns are refused", () => {
    const g = game(["bomb"]);
    expect(() => applyCard(g, 0, { card: "bomb", r: 2, c: 2 }, opts)).toThrow(/no tiles/);
    expect(() => applyCard(g, 0, { card: "bomb", r: 99, c: 2 }, opts)).toThrow();
    expect(() => applyCard(g, 0, { card: "quake", r: 2, c: 2 }, opts)).toThrow(/don't have/);
    expect(() => applyCard(g, 1, { card: "bomb", r: 2, c: 2 }, opts)).toThrow(/not your turn/);
    expect(g.wild!.hands[0]).toEqual(["bomb"]);
  });

  it("Earthquake clears the row and the column through a square, counting the crossing once", () => {
    const g = game(["quake"]);
    put(g, 10, 9, "CAT"); put(g, 9, 10, "C"); put(g, 11, 10, "TS"); g.board[10][9]!.b = true;
    const before = total(g);
    const m = applyCard(g, 0, { card: "quake", r: 10, c: 10 }, opts);
    expect(m.count).toBe(5);
    expect(m.hit!.map((h) => h.l).sort().join("")).toBe("ACCTT");
    expect(g.board.flat().filter(Boolean)).toEqual([{ l: "S" }]); // beside the column, so it stays
    expect(total(g)).toBe(before);
    expect(g.bag).toContain(BLANK);

    const e = game(["quake"]); // an empty square works, from the edge too
    put(e, 10, 9, "CAT"); put(e, 0, 0, "S"); put(e, 5, 5, "A");
    expect(applyCard(e, 0, { card: "quake", r: 0, c: 10 }, opts).count).toBe(2);
    expect(e.board[5][5]).toEqual({ l: "A" });
  });

  it("Earthquake is refused where there is nothing to clear, and from pages showing the old rule", () => {
    const g = game(["quake"]);
    put(g, 10, 9, "CAT");
    const before = JSON.stringify(g);
    expect(() => applyCard(g, 0, { card: "quake", r: 2, c: 2 }, opts)).toThrow(/no tiles/);
    expect(() => applyCard(g, 0, { card: "quake", r: 10, c: 10, axis: "row" }, opts)).toThrow(/open it again/);
    expect(JSON.stringify(g)).toBe(before);
  });

  it("a board emptied by a card restarts from the centre", () => {
    const g = game(["quake"]);
    put(g, 10, 9, "CAT");
    applyCard(g, 0, { card: "quake", r: 10, c: 0 }, opts);
    expect(g.board.flat().some(Boolean)).toBe(false);
    expect(() => applyPlay(g, 0, CAT.map((t) => ({ ...t, r: 3 })), opts)).toThrow(/centre/);
    applyPlay(g, 0, CAT, opts);
  });

  it("Alchemist turns one of your tiles into a letter worth 0, which plays like that letter", () => {
    const g = game(["alchemist"]);
    const m = applyCard(g, 0, { card: "alchemist", tile: "Q", letter: "t" }, opts);
    expect(g.racks[0]).toEqual(["C", "A", "T", "S", "E", "E", "E", "QT"]);
    expect(rackValue(["QT", "A"])).toBe(1);
    expect(JSON.stringify(m)).not.toMatch(/Q|"T"/); // rivals aren't told
    expect(JSON.stringify(viewFor(g, g.seats[1], "x", 1))).not.toContain("QT");
    const tiles = [CAT[0], CAT[1], { ...CAT[2], b: true, t: "QT" }];
    for (const bad of [{ ...CAT[2], l: "S", t: "QT" }, { ...CAT[2], t: "ZT" }, { ...CAT[2], b: true }]) {
      expect(() => applyPlay(g, 0, [CAT[0], CAT[1], bad], opts)).toThrow(/don't have/);
    }
    const plain = game();
    const full = applyPlay(plain, 0, CAT, opts).score;
    const play = applyPlay(g, 0, tiles.map((t) => ({ ...t, b: false })), opts); // can't be passed off as a real T
    expect(play.score).toBeLessThan(full);
    expect(g.racks[0]).toContain("T"); // the real T is still there
    expect(JSON.stringify(play)).not.toContain("Q");
    expect(viewFor(g, g.seats[1], "x", 1).board[10][11]).toEqual({ l: "T", b: true });
  });

  it("a changed tile turns back when it leaves for the bag or another player", () => {
    const make = (hand: WildCard[]) => { const g = game(hand); g.racks[0] = ["C", "A", "S", "E", "E", "E", "E", "QT"]; g.bag = Array(9).fill("I"); return g; };
    const swap = make([]);
    applyExchange(swap, 0, ["QT"], rng());
    expect([...swap.bag].sort().join("")).toBe("IIIIIIIIQ");

    const thief = make(["thief"]);
    applyCard(thief, 0, { card: "thief", tiles: ["QT"] }, opts);
    expect(thief.bag).toContain("Q");
    const rob = make(["thief"]);
    rob.bag = []; rob.racks[1] = ["ZE"];
    applyCard(rob, 0, { card: "thief", tiles: ["QT"] }, opts);
    expect(rob.racks[1]).toEqual(["Q"]);
    expect(rob.racks[0]).toContain("Z");

    const bomb = make(["bomb"]);
    applyPlay(bomb, 0, [CAT[0], CAT[1], { ...CAT[2], b: true, t: "QT" }], opts);
    bomb.turn = 0; bomb.bag = [];
    applyCard(bomb, 0, { card: "bomb", r: 10, c: 10 }, opts);
    expect([...bomb.bag].sort().join("")).toBe("ACQ");
  });

  it("Alchemist refuses bad changes and changes nothing", () => {
    const g = game(["alchemist"]);
    g.racks[0][7] = BLANK;
    const before = JSON.stringify(g);
    const bad = [{}, { tile: "Z", letter: "A" }, { tile: "C" }, { tile: "C", letter: "C" }, { tile: "C", letter: "AB" }, { tile: "C", letter: "?" }, { tile: BLANK, letter: "A" }];
    for (const p of bad) expect(() => applyCard(g, 0, { card: "alchemist", ...p }, opts)).toThrow();
    expect(() => applyCard(g, 0, { card: "alchemist", r: 10, c: 10, letter: "B" }, opts)).toThrow(/open it again/);
    expect(JSON.stringify(g)).toBe(before);
  });

  it("Thief swaps with the bag first, and with an opponent only when the bag is empty", () => {
    const g = game(["thief"], 3);
    const rivals = JSON.stringify(g.racks.slice(1));
    const before = total(g);
    applyCard(g, 0, { card: "thief", tile: "Q" }, opts);
    expect(g.racks[0]).toHaveLength(8);
    expect(JSON.stringify(g.racks.slice(1))).toBe(rivals);
    expect(total(g)).toBe(before);

    const h = game(["thief"], 3);
    h.bag = []; h.racks[2] = ["Z"];
    expect(() => applyCard(h, 0, { card: "thief", tile: "Q" }, opts)).toThrow(/who/);
    expect(h.racks[0]).toContain("Q");
    const m = applyCard(h, 0, { card: "thief", tile: "Q", victim: 2 }, opts);
    expect(h.racks[2]).toEqual(["Q"]);
    expect(h.racks[0]).toContain("Z");
    expect(m.victim).toBe(2);
    expect(JSON.stringify(m)).not.toMatch(/"Q"|"Z"/); // the letters stay private
  });

  it("Thief swaps up to three tiles, and never hands your own back", () => {
    for (let seed = 1; seed < 40; seed++) {
      const g = game(["thief"]);
      g.bag = ["Z", "X", "J"];
      const m = applyCard(g, 0, { card: "thief", tiles: ["Q", "E", "E"] }, { ...opts, rng: rng(seed) });
      expect([...g.racks[0]].sort().join("")).toBe("ACEJSTXZ");
      expect([...g.bag].sort().join("")).toBe("EEQ");
      expect(m.count).toBe(3);
    }
    const h = game(["thief"]);
    h.bag = []; h.racks[1] = ["Z", BLANK, "J"];
    applyCard(h, 0, { card: "thief", tiles: ["Q", "E"] }, opts);
    expect(h.racks[0]).toHaveLength(8);
    expect(h.racks[1]).toHaveLength(3);
    expect(h.racks[1]).toEqual(expect.arrayContaining(["Q", "E"]));
  });

  it("Thief refuses bad swaps and changes nothing", () => {
    const g = game(["thief"]);
    g.bag = ["Z", "X"];
    const before = JSON.stringify(g);
    const bad = [[], ["Q", "E", "E", "E"], ["Q", "Q"], ["Q", "E", "E"], ["W"], "QE", [null], [{}]];
    for (const tiles of bad) expect(() => applyCard(g, 0, { card: "thief", tiles: tiles as string[] }, opts)).toThrow();
    expect(() => applyCard(g, 0, { card: "thief" }, opts)).toThrow(/which tiles/);
    g.bag = []; g.racks[1] = ["Z"];
    const empty = JSON.stringify(g);
    expect(() => applyCard(g, 0, { card: "thief", tiles: ["Q", "E"] }, opts)).toThrow(/only 1 tile/);
    expect(JSON.stringify(g)).toBe(empty);
    g.bag = ["Z", "X"]; g.racks[1] = JSON.parse(before).racks[1];
    expect(JSON.stringify(g)).toBe(before);
  });

  it("Encore gives one extra turn, with no second card in it", () => {
    const g = game(["encore", "bomb"]);
    applyCard(g, 0, { card: "encore" }, opts);
    applyPlay(g, 0, CAT, opts);
    expect(g.turn).toBe(0);
    expect(() => applyCard(g, 0, { card: "bomb", r: 10, c: 10 }, opts)).toThrow(/one card/);
    g.racks[0][0] = "S";
    applyPlay(g, 0, [{ r: 10, c: 12, l: "S" }], opts);
    expect(g.turn).toBe(1);
  });

  it("one-device games can use a card and undo it", () => {
    const g = newWordsGame({ names: ["A", "B"], variant: "wild", hideRacks: true }, rng());
    g.state.wild!.hands[g.state.turn] = ["bomb"];
    put(g.state, 10, 9, "CAT");
    const before = JSON.stringify(g.state);
    useCard(g, { card: "bomb", r: 10, c: 10 }, opts.isWord, rng());
    expect(g.state.board[10][10]).toBeNull();
    undo(g);
    expect(JSON.stringify(g.state)).toBe(before);
  });
});
