import { describe, expect, it } from "vitest";
import {
  act, actForAbsent, addCpu, BANKROLL, compareHands, deal, dealAt, evaluate, historyFor, leave, legal, newTable, pokerViewFor, potsOf,
  recordOf, remove, resetBankroll, running, seatOf, show, sit, sitOut, topUp, type PokerState,
} from "../src/shared/poker";

function rng(seed: number) {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
const v = (s: string) => evaluate(s.split(" "));
function table(...stacks: number[]): PokerState {
  const t = newTable();
  stacks.forEach((n, i) => { sit(t, "abcdefgh"[i], "ABCDEFGH"[i], 2000); t.accounts["abcdefgh"[i]].balance += 2000 - n; t.seats[i]!.stack = n; });
  return t;
}
const go = (t: PokerState, what: string, to?: number) => {
  const h = t.hand!;
  act(t, h.players[h.toAct!].id, { do: what, to, seq: h.seq });
};
const turn = (t: PokerState) => (t.hand!.toAct === null ? null : t.hand!.players[t.hand!.toAct].id);
const chips = (t: PokerState) => Object.values(t.accounts).reduce((n, a) => n + a.balance - a.granted, 0)
  + t.seats.reduce((n, s) => n + (s?.stack ?? 0), 0) + (running(t) ? t.hand.players.reduce((n, p) => n + p.put, 0) : 0);

describe("hand values", () => {
  it("ranks every category in order and names it", () => {
    const hands: [string, string][] = [
      ["As Ks Qs Js Ts 2d 3c", "Royal flush"], ["5s 4s 3s 2s As Kd Kc", "Straight flush, Five high"],
      ["9s 9h 9d 9c Ks Kd 2c", "Four of a kind, Nines"], ["6s 6h 6d Kc Ks Kd 2c", "Full house, Kings over Sixes"],
      ["As Js 8s 4s 2s Kd Kc", "Flush, Ace high"], ["Ts 9d 8c 7h 6s 2d 2c", "Straight, Ten high"],
      ["5s 4d 3c 2h As Kd 9c", "Straight, Five high"], ["7s 7d 7c Kh Qs 2d 3c", "Three of a kind, Sevens"],
      ["Ks Kd 9c 9h 4s 4d Ac", "Two pair, Kings and Nines"], ["Ks Kd 9c 8h 4s 3d Ac", "Pair of Kings"], ["As Jd 9c 8h 4s 3d 2c", "Ace high"],
    ];
    hands.forEach(([h, name]) => expect(v(h).name).toBe(name));
    for (let i = 1; i < hands.length; i++) expect(compareHands(v(hands[i - 1][0]), v(hands[i][0]))).toBeGreaterThan(0);
  });
  it("uses kickers, and ties when the best five are the same", () => {
    expect(compareHands(v("Ks Kd Ac 8h 4s"), v("Kh Kc Qc 8d 4d"))).toBeGreaterThan(0);
    expect(compareHands(v("2s 3d Ac Kh Qs Jd Tc"), v("4s 5d Ac Kh Qs Jd Tc"))).toBe(0);
    expect(compareHands(v("Ks Kd 9c 9h 4s 4d Ac"), v("Kh Kc 9s 9d As 2d 3c"))).toBe(0); // third pair doesn't count
  });
});

describe("betting", () => {
  it("posts blinds and starts left of the big blind; heads-up the dealer is small blind and acts first, then last", () => {
    const t = table(2000, 2000, 2000);
    deal(t, "a", 0, rng(1));
    expect(t.seats.map((s) => s?.stack)).toEqual([2000, 1995, 1990, ...Array(5).fill(undefined)]);
    expect(turn(t)).toBe("a");
    const u = table(2000, 2000);
    deal(u, "a", 0, rng(1));
    expect(u.seats[0]!.stack).toBe(1995);
    expect(turn(u)).toBe("a");
    go(u, "call");
    expect(turn(u)).toBe("b"); // the big blind still gets to raise
    go(u, "check");
    expect(u.hand!.board).toHaveLength(3);
    expect(turn(u)).toBe("b");
  });

  it("enforces minimum raises, and a short all-in doesn't reopen the betting", () => {
    const t = table(2000, 2000, 130);
    deal(t, "a", 0, rng(2)); // a dealer, b small, c big
    expect(() => go(t, "raise", 15)).toThrow(/to 20/);
    expect(() => go(t, "check")).toThrow(/to call/);
    go(t, "raise", 100);
    expect(legal(t)!.minTo).toBe(190);
    go(t, "call");
    go(t, "raise", 130); // c is all in for 30 more: less than a full raise
    expect(legal(t)).toMatchObject({ call: 30, canRaise: false });
    expect(() => go(t, "raise", 400)).toThrow(/can't raise/);
    go(t, "call"); go(t, "call");
    expect(t.hand!.street).toBe(1);
  });

  it("rejects stale taps, other people's turns and silly amounts", () => {
    const t = table(2000, 2000);
    deal(t, "a", 0, rng(3));
    expect(() => act(t, "a", { do: "call", seq: 99 })).toThrow(/moved on/);
    expect(() => act(t, "b", { do: "call", seq: t.hand!.seq })).toThrow(/not your turn/);
    for (const to of [NaN, 20.5, -5, "50", 1e9, Infinity]) expect(() => act(t, "a", { do: "raise", to, seq: t.hand!.seq })).toThrow();
    expect(() => deal(t, "a", 1, rng(1))).toThrow(/isn't over/);
    go(t, "fold");
    expect(() => deal(t, "a", 0, rng(1))).toThrow(/already been dealt/);
  });
});

describe("pots", () => {
  it("splits main and side pots, and keeps a folded player's chips in", () => {
    expect(potsOf([
      { id: "a", put: 100, folded: false }, { id: "b", put: 300, folded: false }, { id: "c", put: 300, folded: false }, { id: "d", put: 50, folded: true },
    ])).toEqual([{ amount: 350, ids: ["a", "b", "c"] }, { amount: 400, ids: ["b", "c"] }]);
  });

  it("all in three ways pays each pot to the right player", () => {
    const t = table(100, 500, 2000);
    deal(t, "a", 0, rng(4));
    const [a, b, c] = t.hand!.players;
    a.hole = ["As", "Ah"]; b.hole = ["Ks", "Kh"]; c.hole = ["Qs", "Qh"];
    t.hand!.deck = ["2c", "7d", "9c", "3h", "4d"];
    go(t, "raise", 100); go(t, "raise", 500);
    expect(legal(t)!.canRaise).toBe(false); // everyone else is all in
    go(t, "call");
    expect(t.hand).toMatchObject({ over: true, showdown: true });
    expect(t.seats.slice(0, 3).map((s) => s!.stack)).toEqual([300, 800, 1500]);
    expect(t.hand!.wins.map((w) => [w.id, w.amount])).toEqual([["b", 800], ["a", 300]]);
    expect(t.hand!.players.map((p) => p.shown)).toEqual([true, true, false]); // the loser's cards stay hidden
  });

  it("a split pot gives the odd chip to the first winner left of the dealer", () => {
    const t = table(2000, 2000, 2000);
    deal(t, "a", 0, rng(5));
    const [a, b, c] = t.hand!.players;
    a.hole = ["2s", "3h"]; b.hole = ["2h", "3s"]; c.hole = ["2d", "3d"];
    t.hand!.deck = ["Ts", "Jd", "Qc", "Kh", "As"];
    go(t, "call"); go(t, "fold"); go(t, "check"); // b's 5 stays in: pot 25
    while (!t.hand!.over) go(t, "check");
    expect(t.hand!.wins.map((w) => [w.id, w.amount])).toEqual([["c", 13], ["a", 12]]);
  });
});

it("shows side pots only once an all-in has been matched, not for unequal blinds", () => {
  const t = table(100, 2000, 2000);
  deal(t, "a", 0, rng(12));
  expect(pokerViewFor(t, "a", 1).hand!.pots.length).toBeLessThan(2);
  go(t, "raise", 100); go(t, "call"); go(t, "call");
  go(t, "raise", 50); go(t, "call");
  expect(pokerViewFor(t, "a", 1).hand!.pots).toEqual([{ amount: 300, ids: ["a", "b", "c"] }, { amount: 100, ids: ["b", "c"] }]);
});

describe("chips and seats", () => {
  it("caps buy-ins and top-ups at 2,000, but winnings can go past it", () => {
    const t = newTable();
    expect(() => sit(t, "a", "A", 2001)).toThrow();
    expect(() => sit(t, "a", "A", 199)).toThrow();
    sit(t, "a", "A", 1500); sit(t, "b", "B", 2000);
    expect(t.accounts.a.balance).toBe(BANKROLL - 1500);
    expect(() => topUp(t, "a", 501)).toThrow(/2,000/);
    deal(t, "a", 0, rng(6));
    topUp(t, "a", 500); // waits for the hand to finish
    expect(t.seats[0]!.stack).toBe(1495);
    go(t, "fold");
    expect(t.seats[0]!.stack).toBe(1995);
    expect(t.seats[1]!.stack).toBe(2005);
    expect(() => topUp(t, "b", 1)).toThrow();
  });

  it("leaving mid-hand waits for the hand to end; newcomers wait for the next deal", () => {
    const t = table(2000, 2000);
    deal(t, "a", 0, rng(7));
    leave(t, "a");
    sit(t, "c", "C", 1000);
    expect(seatOf(t, "a")).toBe(0);
    expect(t.hand!.players).toHaveLength(2);
    go(t, "fold");
    expect(seatOf(t, "a")).toBe(-1);
    expect(t.accounts.a.balance).toBe(BANKROLL - 5);
    deal(t, "b", 1, rng(8));
    expect(t.hand!.players.map((p) => p.id)).toEqual(["b", "c"]);
  });

  it("only gives a new million to someone who is out, and counts it", () => {
    const t = table(2000, 2000);
    expect(() => resetBankroll(t, "a", "A")).toThrow();
    leave(t, "a");
    t.accounts.a.balance = 150;
    resetBankroll(t, "a", "A");
    expect(pokerViewFor(t, "a", 1).leaders.find((l) => l.id === "a")).toMatchObject({ profit: 150 - BANKROLL, resets: 1 });
  });

  it("others can act for someone absent only after a minute, and that player then sits out", () => {
    const t = table(2000, 2000, 2000);
    deal(t, "a", 0, rng(9), 1000);
    expect(() => actForAbsent(t, "b", "B", t.hand!.seq, 30_000)).toThrow(/longer/);
    actForAbsent(t, "b", "B", t.hand!.seq, 62_000);
    expect(t.hand!.players[0].folded).toBe(true);
    expect(t.seats[0]!.sitOut).toBe(true);
    expect(turn(t)).toBe("b");
  });

  it("removing someone from the room mid-hand folds them and returns their chips", () => {
    const t = table(2000, 2000, 2000);
    deal(t, "a", 0, rng(10));
    remove(t, "c");
    expect(turn(t)).toBe("a");
    go(t, "call"); go(t, "fold");
    expect(t.hand!.over).toBe(true);
    expect(t.accounts.c.balance).toBe(BANKROLL - 10);
  });
});

describe("secrecy", () => {
  it("never reveals other people's cards or the deck, live or in the history, unless shown", () => {
    const t = table(2000, 2000, 2000);
    deal(t, "a", 0, rng(11));
    const hidden = [...t.hand!.deck, ...t.hand!.players[1].hole, ...t.hand!.players[2].hole];
    const leaks = (x: unknown) => hidden.some((c) => JSON.stringify(x).includes(`"${c}"`));
    expect(leaks(pokerViewFor(t, "a", 1))).toBe(false);
    expect(pokerViewFor(t, "a", 1).hand!.myCards).toEqual(t.hand!.players[0].hole);
    expect(pokerViewFor(t, "z", 1).hand!.myCards).toBeNull();
    go(t, "fold"); go(t, "fold");
    expect(leaks(pokerViewFor(t, "a", 1))).toBe(false); // winning without a showdown doesn't show
    expect(leaks(historyFor(recordOf(t.hand!), "a"))).toBe(false);
    show(t, "c");
    expect(historyFor(recordOf(t.hand!), "a").players.map((p) => !!p.hole)).toEqual([true, false, true]);
  });
});

it("plays 3,000 random hands without losing or inventing a chip", () => {
  const r = rng(42);
  const t = newTable();
  const ids = "abcdefgh".split("");
  let hands = 0, side = 0;
  while (hands < 3000) {
    for (const id of ids) {
      const s = t.seats[seatOf(t, id)];
      if (!s) { if (r(3)) sit(t, id, id, 200 + r(1801)); }
      else if (s.stack === 0) topUp(t, id, 1 + r(2000));
      else if (r(25) === 0) leave(t, id);
    }
    if (t.seats.filter(Boolean).length < 2) continue;
    deal(t, t.seats.find(Boolean)!.id, t.handNo, r);
    hands++;
    for (let guard = 0; running(t); guard++) {
      expect(guard).toBeLessThan(400);
      if (r(60) === 0) { remove(t, ids[r(8)]); expect(chips(t)).toBe(0); continue; }
      const l = legal(t)!, x = r(10);
      if (x < 2 && l.call) go(t, "fold");
      else if (x > 6 && l.canRaise) go(t, "raise", x === 9 ? l.maxTo : l.minTo + r(l.maxTo - l.minTo + 1));
      else go(t, l.call ? "call" : "check");
      expect(chips(t)).toBe(0);
    }
    const h = t.hand!;
    if (h.wins.length > 1) side++;
    expect(h.wins.reduce((n, w) => n + w.amount, 0)).toBe(h.players.reduce((n, p) => n + p.put, 0));
    expect(t.seats.every((s) => !s || s.stack >= 0)).toBe(true);
    if (h.showdown) expect(h.board).toHaveLength(5);
  }
  expect(side).toBeGreaterThan(50);
});

describe("dealing by itself", () => {
  it("waits a few seconds, longer after a showdown and longest after an all-in", () => {
    const t = table(2000, 2000);
    t.changedAt = 0;
    deal(t, "a", 0, rng(1), 101000);
    expect(dealAt(t)).toBeNull();
    act(t, "a", { do: "fold", seq: t.hand!.seq }, 101000);
    expect(dealAt(t)).toBe(104500);
    deal(t, "a", 1, rng(2), 105000);
    const first = turn(t)!, h = () => t.hand!.seq;
    act(t, first, { do: "raise", to: 1900, seq: h() }, 105000);
    act(t, turn(t)!, { do: legal(t)!.canRaise ? "raise" : "call", to: legal(t)!.maxTo, seq: h() }, 105000);
    if (turn(t)) act(t, turn(t)!, { do: "call", seq: h() }, 105000);
    expect(t.hand).toMatchObject({ over: true, ran: 5 });
    // The loser has nothing left (unless they split it), so there's no one to deal to until they buy more.
    const broke = t.seats.find((x) => x?.stack === 0);
    expect(broke).toBeTruthy();
    expect(dealAt(t)).toBeNull();
    broke!.stack = 500;
    expect(dealAt(t)).toBe(105000 + 6000 + 2600 + 700);
  });
  it("gives newcomers a moment, and stops when only one person or only computers would play", () => {
    const t = newTable();
    sit(t, "a", "A", 2000);
    expect(dealAt(t)).toBeNull();
    addCpu(t, "a");
    expect(dealAt(t)! - Date.now()).toBeGreaterThan(4000);
    addCpu(t, "a");
    sitOut(t, "a");
    expect(dealAt(t)).toBeNull();
  });
});
