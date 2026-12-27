import { describe, expect, it } from "vitest";
import {
  act, addCpu, BANKROLL, compareHands, cpuDue, cpuToAct, deal, evaluate, isCpu, leave, legal, newTable, playCpu, pokerViewFor,
  removeCpu, running, seatOf, sit, spotFor, type Card, type PokerState,
} from "../src/shared/poker";
import { decide, equity, score } from "../src/shared/pokerbot";

function mk(seed: number) {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
const R = "23456789TJQKA", int = (c: Card) => R.indexOf(c[0]) * 4 + "shdc".indexOf(c[1]);
const ints = (s: string) => s.split(" ").map(int);
const chips = (t: PokerState) => Object.values(t.accounts).reduce((n, a) => n + a.balance - a.granted, 0)
  + t.seats.reduce((n, s) => n + (s?.stack ?? 0), 0) + (running(t) ? t.hand.players.reduce((n, p) => n + p.put, 0) : 0);

describe("computer poker player", () => {
  it("scores hands in the same order as the rules do", () => {
    const r = mk(1);
    for (let i = 0; i < 8000; i++) {
      const deck: Card[] = [];
      while (deck.length < 9) { const c = R[r(13)] + "shdc"[r(4)]; if (!deck.includes(c)) deck.push(c); }
      const a = deck.slice(0, 7), b = deck.slice(2, 9);
      expect(Math.sign(score(a.map(int)) - score(b.map(int)))).toBe(Math.sign(compareHands(evaluate(a), evaluate(b))));
    }
  });

  it("estimates winning chances correctly", () => {
    const any = { width: 1, bets: 0, calls: 0 };
    expect(equity(ints("As Ah"), [], [any], mk(2), 8000)).toBeCloseTo(0.85, 1);
    expect(equity(ints("7s 2h"), [], [any], mk(3), 8000)).toBeCloseTo(0.35, 1);
    expect(equity(ints("As Ks"), ints("Qs Js Ts 2d 3c"), [any, any], mk(4), 200)).toBe(1);
  });

  it("plays only from what it's allowed to see: changing hidden cards never changes its decision", () => {
    let checked = 0;
    for (let g = 0; g < 150; g++) {
      const r = mk(100 + g), t = newTable();
      sit(t, "a", "A", 2000); addCpu(t, "a"); addCpu(t, "a");
      deal(t, "a", 0, r);
      for (let k = 0; running(t) && k < 60; k++) {
        if (!cpuToAct(t)) { const l = legal(t)!; act(t, "a", { do: l.call ? "call" : "check", seq: t.hand.seq }); continue; }
        const u = structuredClone(t) as typeof t, h = u.hand, me = h.toAct!;
        const hidden = [...h.deck, ...h.players.filter((_, i) => i !== me).flatMap((p) => p.hole)].reverse();
        h.players.forEach((p, i) => { if (i !== me) p.hole = [hidden.pop()!, hidden.pop()!]; });
        h.deck = hidden;
        expect(decide(spotFor(u), mk(g * 100 + k), 100)).toEqual(decide(spotFor(t), mk(g * 100 + k), 100));
        checked++;
        playCpu(t, r);
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it("does the obvious things: raises aces, folds rubbish to a raise, never folds the best possible hand", () => {
    const t = newTable();
    sit(t, "a", "A", 2000); addCpu(t, "a");
    deal(t, "a", 0, mk(5)); // you are the dealer and act first
    act(t, "a", { do: "raise", to: 60, seq: t.hand!.seq });
    const cpu = t.hand!.players[1];
    for (let i = 0; i < 20; i++) {
      cpu.hole = ["As", "Ah"]; expect(decide(spotFor(t), mk(i)).do).toBe("raise");
      cpu.hole = ["7s", "2h"]; expect(decide(spotFor(t), mk(i)).do).toBe("fold");
    }
    cpu.hole = ["As", "Ks"]; t.hand!.deck = ["2d", "3c", "Ts", "Js", "Qs"];
    act(t, "cpu:chip", { do: "call", seq: t.hand!.seq });
    act(t, "cpu:chip", { do: "check", seq: t.hand!.seq });
    act(t, "a", { do: "raise", to: 1940, seq: t.hand!.seq });
    for (let i = 0; i < 20; i++) expect(decide(spotFor(t), mk(i)).do).toBe("call");
  });

  it("waits a moment before acting, and never deals by itself", () => {
    const t = newTable();
    sit(t, "a", "A", 2000); addCpu(t, "a");
    deal(t, "a", 0, mk(6), 1000);
    act(t, "a", { do: "call", seq: t.hand!.seq }, 1000);
    expect([cpuDue(t, 1500), cpuDue(t, 2100)]).toEqual([false, true]);
  });

  it("only seated people can add or remove them, up to three, and never remove a person", () => {
    const t = newTable();
    expect(() => addCpu(t, "z")).toThrow(/not at the table/);
    sit(t, "a", "A", 2000); sit(t, "b", "B", 2000);
    addCpu(t, "a"); addCpu(t, "a"); addCpu(t, "b");
    expect(() => addCpu(t, "a")).toThrow(/up to 3/);
    expect(() => removeCpu(t, "a", "b")).toThrow(/isn't a computer/);
    expect(() => removeCpu(t, "z", "cpu:dot")).toThrow();
    removeCpu(t, "a", "cpu:dot");
    expect(seatOf(t, "cpu:dot")).toBe(-1);
  });

  it("leaves when the last person does, even mid-hand", () => {
    const t = newTable();
    sit(t, "a", "A", 2000); addCpu(t, "a"); addCpu(t, "a");
    leave(t, "a");
    expect(t.seats.some(Boolean)).toBe(false);
    sit(t, "a", "A", 2000); addCpu(t, "a");
    deal(t, "a", 0, mk(7));
    leave(t, "a");
    act(t, "a", { do: "fold", seq: t.hand!.seq });
    expect(t.seats.some(Boolean)).toBe(false);
    expect(chips(t)).toBe(0);
  });

  it("beats someone who calls too much, keeps chips balanced and tops itself up", () => {
    const r = mk(11), t = newTable();
    sit(t, "a", "A", 2000); addCpu(t, "a"); addCpu(t, "a");
    t.accounts["cpu:chip"].balance = 100; t.accounts["cpu:chip"].granted = 2100; // nearly broke: must refund itself
    for (let i = 0; i < 1500; i++) {
      const s = t.seats[seatOf(t, "a")]!;
      if (s.stack < 500) { t.accounts.a.balance -= 1500; s.stack += 1500; }
      deal(t, "a", t.handNo, r);
      while (running(t)) {
        if (cpuToAct(t)) { playCpu(t, r); continue; }
        const l = legal(t)!;
        act(t, "a", { do: !l.call ? "check" : l.call > 300 && r(2) ? "fold" : "call", seq: t.hand.seq });
      }
      expect(chips(t)).toBe(0);
      expect(t.seats.filter((x) => x && isCpu(x.id)).every((x) => x!.stack >= 1000)).toBe(true);
    }
    const lead = pokerViewFor(t, "a", 1).leaders;
    expect(lead.find((l) => l.id === "a")!.profit).toBeLessThan(-5000);
    expect(lead.reduce((n, l) => n + l.profit, 0)).toBe(0);
    expect(BANKROLL).toBe(1_000_000);
  }, 30_000);
});
