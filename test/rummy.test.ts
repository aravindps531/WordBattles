import { describe, expect, it } from "vitest";
import {
  arrange, canTakeOpen, createRummy, declare, describeEnd, discard, draw, drop, fullDeck, isJoker, isPrinted, knownCards, leave, playing, rankOf,
  runCpus, rummyViewFor, take, tidy, valueOf, type Card, type Meld, type RummyState,
} from "../src/shared/rummy";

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
const A = { id: "a", name: "Aravind" }, K = { id: "k", name: "Kavya" }, M = { id: "m", name: "Meera" }, C = { cpu: true as const, name: "Chip" };
/** "5s 6s *" with the deck number filled in: a second copy gets a 2. */
const cards = (s: string): Card[] => {
  const seen = new Map<string, number>();
  return s.split(" ").map((c) => { const k = c === "*" ? "*j" : c; seen.set(k, (seen.get(k) ?? 0) + 1); return k + seen.get(k); });
};
const pts = (s: string, wild = "2") => arrange(cards(s), wild).points;

/** The rules for one group, written out separately from the engine. */
function legal(m: Card[], wild: string, pure: boolean): "seq" | "set" | null {
  if (m.length < 3) return null;
  const real = m.filter((c) => (pure ? true : !isJoker(c, wild)));
  if (pure && m.some(isPrinted)) return null;
  if (!real.length) return null;
  if (real.every((c) => c[1] === real[0][1])) {
    for (const aceHigh of [false, true]) {
      const r = real.map((c) => (aceHigh && c[0] === "A" ? 13 : rankOf(c)));
      const span = Math.max(...r) - Math.min(...r) + 1;
      if (new Set(r).size === r.length && span <= m.length && m.length <= 13) return "seq";
    }
  }
  if (!pure && m.length <= 4 && real.every((c) => c[0] === real[0][0]) && new Set(real.map((c) => c[1])).size === real.length) return "set";
  return null;
}

describe("grouping", () => {
  it("counts everything until there is a pure sequence", () => {
    // Three kings and a joker run, but nothing pure.
    expect(pts("Ks Kh Kd 5h 6h * 9c Jd 3s 4c 8d Qh 7s")).toBe(80);
    expect(pts("3s 4s 5s Kh Kd Kc 9c 7d 3h 4c 8d 5h 7s")).toBe(9 + 7 + 3 + 4 + 8 + 5 + 7 + 30); // pure, but the set doesn't count yet
    expect(pts("3s 4s 5s 6h 7h 8h Kh Kd Kc 9c 7d 3h 4c")).toBe(9 + 7 + 3 + 4); // two sequences: now it does
  });
  it("knows a finished hand", () => {
    expect(arrange(cards("3s 4s 5s 6h 7h 8h 9h Kh Kd Kc 9s 9d 9c"), "2").valid).toBe(true);
    expect(arrange(cards("3s 4s 5s 6h * 8h 9h Kh Kd 2c 9s 9d 9c"), "2").valid).toBe(true); // jokers in the second sequence and a set
    expect(arrange(cards("3s 4s * 6h * 8h 9h Kh Kd Kc 9s 9d 9c"), "2").valid).toBe(false); // nothing pure
    expect(arrange(cards("3s 4s 5s 5h 5d 5c Kh Kd Kc Ks 9s 9d 9c"), "2").valid).toBe(false); // one sequence only
    expect(arrange(cards("As 2s 3s 4s 5s 6s 7s 8s 9s Ts Js Qs Ks"), "5").valid).toBe(true); // splits into several
  });
  it("lets a wild card stand for itself in a pure sequence, aces go high or low, and not round the corner", () => {
    expect(arrange(cards("4s 5s 6s 7h 8h 9h Kh Kd Kc Qs Qd Qc Qh"), "5").valid).toBe(true);
    expect(pts("Qs Ks As 4h 5h 6h 7h 9c 9d 9s Jh Jd Jc")).toBe(0);
    expect(pts("Ks As 2s 4h 5h 6h 7h 8h 9d 9s Jh Jd 3c", "7")).toBeGreaterThan(40);
  });
  it("won't put two of the same card in one set", () => {
    expect(pts("3s 4s 5s 6h 7h 8h Kh Kh Kd 9c 9d 9s 9h")).toBe(30);
  });
  it("matches a slow, separately written search on random hands", () => {
    const rng = seeded(11);
    // Every way of splitting the hand into groups and leftovers, checked with `legal`.
    const slow = (hand: Card[], wild: string): number => {
      const total = hand.reduce((n, c) => n + valueOf(c, wild), 0);
      let best = total;
      const go = (left: Card[], loose: number, pure: number, seqs: number, purePts: number) => {
        if (!left.length) {
          if (pure && seqs >= 2) best = Math.min(best, loose);
          if (pure) best = Math.min(best, total - purePts);
          return;
        }
        const [c, ...rest] = left;
        go(rest, loose + valueOf(c, wild), pure, seqs, purePts);
        for (let mask = 1; mask < 1 << rest.length; mask++) {
          const m = [c, ...rest.filter((_, i) => mask & (1 << i))];
          const isPure = legal(m, wild, true) === "seq", any = isPure ? "seq" : legal(m, wild, false);
          if (any) go(rest.filter((_, i) => !(mask & (1 << i))), loose, pure + (isPure ? 1 : 0), seqs + (any === "seq" ? 1 : 0), Math.max(purePts, isPure ? m.reduce((n, x) => n + valueOf(x, wild), 0) : 0));
        }
      };
      go(hand, 0, 0, 0, 0);
      return Math.min(80, best);
    };
    const mixes = [0, 0, 0];
    for (let n = 0; n < 140; n++) {
      // A short deck of low cards, so sequences, sets and jokers collide often.
      const deck = fullDeck().filter((c) => isPrinted(c) || (rankOf(c) < 5 && c[1] !== "c") || (c[0] === "K" && c[1] === "s")), h: Card[] = [];
      while (h.length < 9) h.push(deck.splice(rng(deck.length), 1)[0]);
      const wild = "345"[rng(3)], a = arrange(h, wild);
      expect([h.join(" "), wild, a.points]).toEqual([h.join(" "), wild, slow(h, wild)]);
      expect([...a.melds.flatMap((m) => m.cards), ...a.dead].sort()).toEqual([...h].sort());
      a.melds.forEach((m: Meld) => expect(legal(m.cards, wild, m.kind === "pure")).toBe(m.kind === "set" ? "set" : "seq"));
      mixes[a.second ? 2 : a.pure ? 1 : 0]++;
    }
    expect(Math.min(...mixes)).toBeGreaterThan(5); // all three cases were really tried
  });
  it("is quick even with a fistful of jokers", () => {
    const rng = seeded(4), t0 = performance.now();
    for (let n = 0; n < 2000; n++) { const d = fullDeck(), h: Card[] = []; while (h.length < 13) h.push(d.splice(rng(d.length), 1)[0]); arrange(h, "7"); }
    expect((performance.now() - t0) / 2000).toBeLessThan(1);
    const t1 = performance.now();
    arrange(cards("* * 7s 7h 7d 7c 7s 5s 9h Jd Kc 3s 4h 8d"), "7");
    expect(performance.now() - t1).toBeLessThan(40);
  });
});

/** Three people; seat 0 to discard, holding fourteen cards. */
function setUp(hands: string[], wild = "2", ps = [A, K, M].slice(0, hands.length)): RummyState {
  const g = createRummy(ps, 3, seeded(3)), d = g.deal!, used = new Set<Card>();
  d.hands = hands.map((h) => h.split(" ").map((c) => { const k = c === "*" ? "*j" : c, id = used.has(k + 1) ? k + 2 : k + 1; used.add(id); return id; }));
  const rest = fullDeck().filter((c) => !used.has(c) && !isJoker(c, wild));
  Object.assign(d, { wild, joker: `${wild}d1`, dealer: hands.length - 1, turn: 0, step: "discard", took: null, drew: null, log: [], open: [rest[0]], stock: rest.slice(1), turns: hands.map(() => 1) });
  return g;
}
const WIN = "3s 4s 5s 6h 7h 8h 9h Kh Kd Kc 9s 9d 9c";

describe("a deal", () => {
  it("deals 13 each from two decks and goes round the table", () => {
    const g = createRummy([A, K, M], 3, seeded(5)), d = g.deal!;
    expect(d.hands.map((h) => h.length)).toEqual([13, 13, 13]);
    expect(new Set([...d.hands.flat(), ...d.stock, ...d.open, d.joker]).size).toBe(106);
    const s = d.turn;
    expect(s).toBe((d.dealer + 1) % 3);
    expect(() => draw(g, (s + 1) % 3, seeded(1))).toThrow(/not your turn/);
    expect(() => discard(g, s, d.hands[s][0])).toThrow(/Draw a card first/);
    draw(g, s, seeded(1));
    expect(() => drop(g, s, seeded(1))).toThrow(/already drawn/);
    for (const bad of [d.stock[0], "zz", null]) expect(() => discard(g, s, bad)).toThrow(/from your hand/);
    discard(g, s, d.hands[s][0]);
    expect(d.turn).toBe((s + 1) % 3);
    const up = d.open[d.open.length - 1];
    if (canTakeOpen(d)) { take(g, d.turn); expect(() => discard(g, d.turn, up)).toThrow(/straight back/); expect(knownCards(d.log, d.turn)).toEqual([up]); }
  });
  it("only gives up a joker from the open pile as the first card", () => {
    const g = setUp([WIN, WIN, WIN]), d = g.deal!;
    d.step = "draw"; d.open = ["2h1"];
    expect(canTakeOpen(d)).toBe(true);
    d.log = [{ by: 2, k: "draw" }, { by: 2, k: "discard", c: "2h1" }];
    expect(() => take(g, 0)).toThrow(/Jokers can't be picked/);
  });
  it("scores a declaration, caps at 80, and refuses a wrong one", () => {
    const g = setUp([`${WIN} Qd`, "3h 4h 5h Kh Kd Kc 9c 7d 3c 4c 8d 5d 7s", "Ks Kh Qd Qh Js Jd Ts Tc 9s 8d 7c 6c 4c"]);
    expect(() => declare(g, 0, "9s1", seeded(1))).toThrow(/points are left over/);
    declare(g, 0, "Qd1", seeded(1));
    const r = g.results[0];
    expect(r).toMatchObject({ winner: 0, declared: true });
    expect(r.hands.map((h) => h.points)).toEqual([0, 73, 80]);
    expect(g.scores).toEqual([0, 73, 80]);
    expect(g.deal).toMatchObject({ no: 2, dealer: 0, turn: 1 });
    const h = setUp(["3s 4s * 6h * 8h 9h Kh Kd Kc 9s 9d 9c Qd", WIN]);
    expect(() => declare(h, 0, "Qd1", seeded(1))).toThrow(/pure sequence/);
  });
  it("goes easy on someone who never had a turn", () => {
    const g = setUp([`${WIN} Qd`, "Ks Kh Qd Qh Js Jh Ts Th 9s 8s 7c 6c 5c"]);
    g.deal!.turns = [0, 0];
    declare(g, 0, "Qd1", seeded(1));
    expect(g.scores).toEqual([0, 20]);
  });
  it("charges 20 or 40 for dropping, and ends the deal when one player is left", () => {
    const g = setUp([WIN, WIN, WIN]), d = g.deal!;
    d.step = "draw"; d.turns = [0, 2, 2];
    drop(g, 0, seeded(1));
    expect(d.turn).toBe(1);
    expect(playing(g, 0)).toBe(false);
    drop(g, 1, seeded(1));
    expect(g.results[0]).toMatchObject({ winner: 2, declared: false, scores: [20, 40, 0] });
    expect(g.results[0].hands[2]).toMatchObject({ melds: [], dead: [] }); // the winner needn't show
  });
  it("shuffles the open pile back in when the deck runs out", () => {
    const g = setUp([WIN, WIN]), d = g.deal!;
    d.step = "draw"; d.open = [...d.open, ...d.stock.splice(0)];
    const top = d.open[d.open.length - 1], n = d.open.length;
    draw(g, 0, seeded(1));
    expect(d.open).toEqual([top]);
    expect(d.stock.length).toBe(n - 2);
  });
  it("ends after the agreed deals, lowest total first, ties shared", () => {
    const g = setUp([`${WIN} Qd`, "3h 4h 5h Kh Kd Kc 9c 7d 3c 4c 8d 5d 7s"]);
    g.results = [{}, {}] as never; g.scores = [73, 0];
    declare(g, 0, "Qd1", seeded(1));
    expect(g).toMatchObject({ phase: "finished", winners: [0, 1], deal: null });
    expect(describeEnd(g)).toBe("Aravind and Kavya tie for the win with 73 points.");
    expect(() => draw(g, 0, seeded(1))).toThrow(/finished/);
  });
  it("carries on when someone leaves, until one person is left", () => {
    const g = setUp([WIN, WIN, WIN]), d = g.deal!;
    d.step = "draw";
    leave(g, 0, seeded(1));
    expect(d.turn).toBe(1);
    expect(d.hands[0]).toEqual([]);
    expect(() => leave(g, 0, seeded(1))).toThrow(/already left/);
    leave(g, 2, seeded(1));
    expect(g).toMatchObject({ phase: "finished", winners: [1] });
    const h = createRummy([A, { ...C }, { ...C }], 1, seeded(2));
    leave(h, 0, seeded(1));
    expect(h.phase).toBe("finished"); // computers don't play on alone
  });
});

describe("what people can see", () => {
  it("never shows the deck or anyone else's hand", () => {
    const g = createRummy([A, K, M], 3, seeded(8)), rng = seeded(2);
    for (let i = 0; i < 30; i++) {
      const d = g.deal!, s = d.turn;
      for (const [who, seat] of [["a", 0], ["k", 1], ["m", 2], ["x", -1]] as [string, number][]) {
        const v = rummyViewFor(g, who, "g", 1), text = JSON.stringify({ ...v, results: [] });
        const open = new Set([...d.open, ...d.log.flatMap((e) => e.c ?? [])]);
        const hidden = [...d.stock, ...d.hands.filter((_, k) => k !== seat).flat()].filter((c) => !open.has(c));
        expect(hidden.filter((c) => text.includes(`"${c}"`))).toEqual([]);
        expect(v.deal!.hand).toEqual(seat < 0 ? null : d.hands[seat]);
      }
      if (d.step === "draw") { if (i % 3 || !canTakeOpen(d)) draw(g, s, rng); else take(g, s); } else discard(g, s, d.hands[s].find((c) => c !== d.took));
    }
  });
});

describe("the computer", () => {
  it("plays whole games legally", () => {
    for (let n = 0; n < 6; n++) {
      const rng = seeded(100 + n), g = createRummy([{ ...C }, { ...C }, { ...C }], 3, rng);
      for (let i = 0; i < 400 && g.phase === "play"; i++) {
        runCpus(g, rng, 1);
        if (g.deal) expect(new Set([...g.deal.hands.flat(), ...g.deal.stock, ...g.deal.open, g.deal.joker]).size).toBe(106);
      }
      expect(g.phase).toBe("finished");
    }
  });
  it("doesn't peek, and stops for a person", () => {
    const play = (swap: boolean) => {
      const rng = seeded(7), g = createRummy([{ ...C }, A], 1, rng), d = g.deal!;
      d.turn = 0; d.turns = [1, 1]; // past the point where it might drop
      const hidden = [...d.hands[1], ...d.stock.slice(0, -1)];
      if (swap) hidden.reverse();
      d.hands[1] = hidden.slice(0, 13); d.stock = [...hidden.slice(13), d.stock[d.stock.length - 1]];
      runCpus(g, rng, 1);
      expect(d.turn).toBe(1);
      return d.log;
    };
    expect(play(true)).toEqual(play(false));
  });
  it("sorts a hand without losing a card", () => {
    const h = cards(`${WIN} *`);
    expect([...tidy(h, "2")].sort()).toEqual([...h].sort());
  });
});
