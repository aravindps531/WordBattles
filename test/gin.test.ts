import { describe, expect, it } from "vitest";
import {
  bestMelds, createGin, deadwood, defend, describeDeal, describeLast, discard, draw, fullDeck, ginViewFor, isCpu, knock, knownCards,
  other, pass, points, rankOf, resign, runCpu, seatOf, take, valueOf, type Card, type GinState, type Seat,
} from "../src/shared/gin";

function seeded(seed = 1) {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) % n);
  };
}
const A = { id: "a", name: "Aravind" }, K = { id: "k", name: "Kavya" }, C = { cpu: true as const, name: "Computer" };
const cards = (s: string) => s.split(" ");
/** A game with both hands set: seat 0 to discard holding eleven cards. */
function setUp(mine: string, theirs: string, g = createGin(A, K, seeded(3))): GinState {
  const m = cards(mine), t = cards(theirs);
  const deck = fullDeck().filter((c) => !m.includes(c) && !t.includes(c));
  g.deal = { no: 1, dealer: 1, hands: [m, t], stock: deck.slice(1), discards: [deck[0]], turn: 0, step: "discard", mustDraw: false, took: null, drew: null, log: [] };
  return g;
}

describe("melds", () => {
  it("counts leftovers, with aces low and faces ten", () => {
    expect(deadwood(cards("As 2s 3s Kh Kd Kc 5d 7c 9h Jh"))).toBe(5 + 7 + 9 + 10);
    expect(deadwood(cards("Qs Ks As"))).toBe(21); // no going round the corner
    expect(deadwood(cards("As 2s 3s 4s 5s 6s 7s 8s 9s Ts"))).toBe(0);
  });
  it("shares a card between a set and a run the best way", () => {
    // The 7s belongs in the run (5-6-7-8) or the set of sevens; both can't have it.
    expect(deadwood(cards("5s 6s 7s 8s 7h 7d"))).toBe(14);
    expect(deadwood(cards("4s 5s 6s 7s 7h 7d"))).toBe(0);
  });
  it("matches a brute-force check on random hands", () => {
    const rng = seeded(9);
    const legal = (m: Card[]) => m.length >= 3 && (m.every((c) => c[0] === m[0][0])
      || (m.every((c) => c[1] === m[0][1]) && Math.max(...m.map(rankOf)) - Math.min(...m.map(rankOf)) === m.length - 1));
    // Slow but obviously right: the first card is either left over or in some legal group.
    const slow = (h: Card[]): number => {
      if (!h.length) return 0;
      const [c, ...rest] = h;
      let best = valueOf(c) + slow(rest);
      for (let mask = 1; mask < 1 << rest.length; mask++) {
        const m = [c, ...rest.filter((_, i) => mask & (1 << i))];
        if (m.length <= 8 && legal(m)) best = Math.min(best, slow(rest.filter((_, i) => !(mask & (1 << i)))));
      }
      return best;
    };
    for (let n = 0; n < 150; n++) {
      // A short deck makes overlapping melds common.
      const deck = fullDeck().filter((c) => rankOf(c) < 5), h: Card[] = [];
      while (h.length < 9) h.push(deck.splice(rng(deck.length), 1)[0]);
      const want = slow(h), got = bestMelds(h);
      expect(deadwood(h)).toBe(want);
      expect(got.points).toBe(want);
      expect([...got.melds.flat(), ...got.dead].sort()).toEqual([...h].sort());
      expect(got.melds.every(legal)).toBe(true);
    }
  });
  it("lays off in sequence, and breaks its own meld when that's better", () => {
    expect(defend(cards("8s 9s Kh"), [cards("5s 6s 7s")])).toMatchObject({ points: 10, dead: ["Kh"] });
    expect(defend(cards("4d Kh"), [cards("4s 4h 4c")])).toMatchObject({ laid: ["4d"], points: 10 });
    // Keeping 8-8-8 leaves the 9s (9). Laying 8s and 9s on the run instead would strand two eights, so it doesn't.
    expect(defend(cards("8s 8h 8d 9s"), [cards("5s 6s 7s")]).points).toBe(9);
    // With four eights it can do both.
    expect(defend(cards("8s 8h 8d 8c 9s"), [cards("5s 6s 7s")]).points).toBe(0);
  });
});

describe("a deal", () => {
  it("offers the opening card to each player, then makes them draw", () => {
    const g = createGin(A, K, seeded(5)), d = g.deal!, first = other(d.dealer);
    expect([d.hands[0].length, d.hands[1].length, d.discards.length, d.stock.length]).toEqual([10, 10, 1, 31]);
    expect(new Set([...d.hands[0], ...d.hands[1], ...d.discards, ...d.stock]).size).toBe(52);
    expect(() => draw(g, first)).toThrow(/opening card or pass/);
    expect(() => pass(g, d.dealer)).toThrow(/not your turn/);
    pass(g, first); pass(g, d.dealer);
    expect(() => take(g, first)).toThrow(/both passed/);
    expect(() => pass(g, first)).toThrow(/only pass on the opening/);
    draw(g, first);
    expect(() => draw(g, first)).toThrow(/already drawn/);
    const c = d.hands[first][0];
    discard(g, first, c, seeded(1));
    expect(d.turn).toBe(d.dealer);
    expect(describeLast(d.log, ["Aravind", "Kavya"])).toMatch(/drew from the deck and discarded/);
  });
  it("won't let a card picked up go straight back, or a card you don't hold", () => {
    const g = createGin(A, K, seeded(5)), d = g.deal!, first = other(d.dealer), up = d.discards[0];
    take(g, first);
    expect(() => discard(g, first, up, seeded(1))).toThrow(/straight back/);
    expect(() => knock(g, first, up, seeded(1))).toThrow(/straight back/);
    for (const bad of [d.stock[0], d.hands[d.dealer][0], undefined, 5]) expect(() => discard(g, first, bad, seeded(1))).toThrow(/from your hand/);
    expect(knownCards(d.log, first)).toEqual([up]);
  });
  it("scores a knock, after lay-offs", () => {
    const g = setUp("5s 6s 7s Kh Kd Kc 2h 2d 2c 9d Qd", "8s 9s Kc As 3d 5h 7h 9c Jd Qh".replace("Kc", "Ts"));
    expect(() => knock(g, 0, "2h", seeded(1))).toThrow(/10 unmatched points or fewer/);
    knock(g, 0, "Qd", seeded(1));
    const r = g.results[0];
    expect(r).toMatchObject({ kind: "knock", winner: 0, bonus: 0 });
    // 8-9-10 of spades is a meld of its own, or lays off; either way it's gone.
    expect(r.hands[1].points).toBe(1 + 3 + 5 + 7 + 9 + 10 + 10);
    expect(r.points).toBe(45 - 9);
    expect(g.scores).toEqual([36, 0]);
    expect(g.deal).toMatchObject({ no: 2, dealer: 0, turn: 1, step: "first" });
  });
  it("gives the undercut on a tie, and never against gin", () => {
    let g = setUp("5s 6s 7s Kh Kd Kc 2h 2d 2c 9d Qd", "Ah As Ad 3h 4h 5h Jc Jd Jh 9c");
    knock(g, 0, "Qd", seeded(1));
    expect(g.results[0]).toMatchObject({ kind: "undercut", winner: 1, points: 25 });
    expect(describeDeal(g.results[0], ["You", "Kavya"])).toBe("Kavya undercut you and won 25 points.");
    g = setUp("5s 6s 7s Kh Kd Kc 2h 2d 2c 2s Qd", "Ah As Ad 3h 4h 5h Jc Jd Jh 8s");
    knock(g, 0, "Qd", seeded(1));
    expect(g.results[0]).toMatchObject({ kind: "gin", winner: 0, points: 33 }); // the 8s can't be laid off
    expect(g.results[0].hands[1].laid).toEqual([]);
  });
  it("ends with no score when two cards are left, and the same player deals again", () => {
    const g = setUp("5s 6s 7s Kh Kd 9c 2h 4d 2c 9d Qd", "Ah As Ad 3h 4h 5h Jc Jd Jh 8s");
    g.deal!.stock = g.deal!.stock.slice(0, 2);
    discard(g, 0, "Qd", seeded(1));
    expect(g.results[0]).toMatchObject({ kind: "dead", winner: null, points: 0 });
    expect(g.deal).toMatchObject({ no: 2, dealer: 1 });
  });
  it("finishes at 100, or on resigning", () => {
    const g = setUp("5s 6s 7s Kh Kd Kc 2h 2d 2c 2s Qd", "Ah As Ad 3h 4h 5h Jc Jd Jh 8s");
    g.scores = [67, 90];
    knock(g, 0, "Qd", seeded(1));
    expect(g).toMatchObject({ phase: "finished", scores: [100, 90], deal: null, result: { winner: 0, reason: "points" } });
    expect(() => draw(g, 1)).toThrow(/finished/);
    const h = createGin(A, K, seeded(1)); resign(h, 0);
    expect(h.result).toEqual({ winner: 1, reason: "resigned" });
  });
});

describe("what people can see", () => {
  it("never shows the deck or a hand that isn't yours", () => {
    const g = createGin(A, K, seeded(8)), rng = seeded(2);
    for (let i = 0; i < 12; i++) {
      const d = g.deal!, s = d.turn;
      for (const [who, seat] of [["a", 0], ["k", 1], ["x", null]] as [string, Seat | null][]) {
        const v = ginViewFor(g, who, "g", 1), text = JSON.stringify({ ...v, results: [] });
        const open = new Set([...d.discards, ...knownCards(d.log, 0), ...knownCards(d.log, 1), ...d.log.flatMap((e) => e.c ?? [])]);
        const hidden = [...d.stock, ...(seat === 0 ? [] : d.hands[0]), ...(seat === 1 ? [] : d.hands[1])].filter((c) => !open.has(c));
        expect(hidden.filter((c) => text.includes(`"${c}"`))).toEqual([]);
        expect(v.deal!.hand).toEqual(seat === null ? null : d.hands[seat]);
      }
      if (d.step === "first") pass(g, s); else if (d.step === "draw") (d.mustDraw || i % 3 ? draw : take)(g, s); else discard(g, s, d.hands[s].find((c) => c !== d.took), rng);
    }
  });
});

describe("the computer", () => {
  it("plays whole games legally, quickly, and without peeking", () => {
    let turns = 0; const t0 = performance.now();
    for (let n = 0; n < 12; n++) {
      const rng = seeded(100 + n), g = createGin({ ...C }, { ...C }, rng);
      for (let i = 0; i < 200 && g.phase === "play"; i++) {
        runCpu(g, rng, 1); turns += 40;
        if (g.deal) expect(new Set([...g.deal.hands[0], ...g.deal.hands[1], ...g.deal.discards, ...g.deal.stock]).size).toBe(52);
      }
      expect(g.phase).toBe("finished");
      expect(Math.max(...g.scores)).toBeGreaterThanOrEqual(100);
    }
    expect((performance.now() - t0) / turns).toBeLessThan(8);
    // Swapping cards it can't see changes nothing about its move.
    const play = (swap: boolean) => {
      const rng = seeded(7), g = createGin({ ...C }, A, rng), d = g.deal!;
      d.dealer = 1; d.turn = 0; d.step = "draw"; d.mustDraw = false;
      d.hands[0] = cards("5s 6s 7s Kh Kd 9c 2h 4d 2c 9d"); d.discards = ["Jd"];
      const rest = fullDeck().filter((c) => !d.hands[0].includes(c) && c !== "Jd" && c !== "3c");
      if (swap) rest.reverse();
      d.hands[1] = rest.slice(0, 10); d.stock = [...rest.slice(10), "3c"];
      runCpu(g, rng, 1);
      return d.log;
    };
    expect(play(true)).toEqual(play(false));
  });
  it("stops when it's a person's turn", () => {
    const g = createGin(A, { ...C }, seeded(4));
    g.deal!.dealer = 0; g.deal!.turn = 1;
    runCpu(g, seeded(4));
    expect(g.deal!.turn).toBe(0);
    expect(isCpu(g.players[1])).toBe(true);
    expect(seatOf(g, "a")).toBe(0);
    expect(points(["Ah", "Kd"])).toBe(11);
  });
});
