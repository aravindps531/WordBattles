/**
 * Gin rummy for two, first to 100 points. Pure rules, no I/O. The server holds the deck and both
 * hands; the views hide them. Melds, lay-offs and scores are always worked out in each player's best
 * interest, so nobody has to add up or can miss a lay-off.
 */
import { chooseDiscard, wantsUpcard } from "./ginbot";

export type Card = string; // "As", "Td"
export type Rng = (n: number) => number;
export type Seat = 0 | 1;
export type GinSide = { id: string; name: string } | { cpu: true; name: string };

export const TARGET = 100;
export const KNOCK_MAX = 10;
export const GIN_BONUS = 25;
export const UNDERCUT_BONUS = 25;
const HAND = 10;
const RANKS = "A23456789TJQK";
const SUITS = "shdc";

export class GinError extends Error {}
const fail = (m: string): never => { throw new GinError(m); };

export const isCpu = (s: GinSide): s is { cpu: true; name: string } => "cpu" in s;
export const sideId = (s: GinSide) => (isCpu(s) ? null : s.id);
export const other = (s: Seat): Seat => (s === 0 ? 1 : 0);
export const rankOf = (c: Card) => RANKS.indexOf(c[0]);
export const valueOf = (c: Card) => Math.min(rankOf(c) + 1, 10);
export const points = (cards: Card[]) => cards.reduce((n, c) => n + valueOf(c), 0);
export const fullDeck = (): Card[] => [...SUITS].flatMap((s) => [...RANKS].map((r) => r + s));
const SYMBOL: Record<string, string> = { s: "\u2660\uFE0E", h: "\u2665\uFE0E", d: "\u2666\uFE0E", c: "\u2663\uFE0E" };
export const cardText = (c: Card) => (c[0] === "T" ? "10" : c[0]) + SYMBOL[c[1]];
/** By suit, then ace to king. */
export const bySuit = (a: Card, b: Card) => SUITS.indexOf(a[1]) - SUITS.indexOf(b[1]) || rankOf(a) - rankOf(b);

// ------------------------------------------------------------------ melds

/** Every possible meld in a hand, as bitmasks over card positions. */
function allMelds(cards: Card[]): number[] {
  const out: number[] = [];
  const at = new Int8Array(52).fill(-1);
  cards.forEach((c, i) => { at[SUITS.indexOf(c[1]) * 13 + rankOf(c)] = i; });
  for (let r = 0; r < 13; r++) {
    const same: number[] = [];
    for (let s = 0; s < 4; s++) if (at[s * 13 + r] >= 0) same.push(1 << at[s * 13 + r]);
    if (same.length < 3) continue;
    const all = same.reduce((a, b) => a | b, 0);
    out.push(all);
    if (same.length === 4) for (const one of same) out.push(all & ~one);
  }
  for (let s = 0; s < 4; s++) {
    for (let from = 0; from < 11; from++) {
      let mask = 0;
      for (let r = from; r < 13 && at[s * 13 + r] >= 0; r++) {
        mask |= 1 << at[s * 13 + r];
        if (r - from >= 2) out.push(mask);
      }
    }
  }
  return out;
}

/** Calls back with every set of melds that don't share a card, including none at all. */
function arrangements(melds: number[], cb: (chosen: number[], used: number) => void) {
  const chosen: number[] = [];
  const go = (from: number, used: number) => {
    cb(chosen, used);
    for (let i = from; i < melds.length; i++) {
      if (melds[i] & used) continue;
      chosen.push(melds[i]);
      go(i + 1, used | melds[i]);
      chosen.pop();
    }
  };
  go(0, 0);
}

/** Points left over once a hand is melded as well as it can be. */
export function deadwood(cards: Card[]): number {
  let covered = 0;
  const melds = allMelds(cards);
  if (melds.length) arrangements(melds, (_, used) => {
    let v = 0;
    for (let i = 0; i < cards.length; i++) if (used & (1 << i)) v += valueOf(cards[i]);
    if (v > covered) covered = v;
  });
  return points(cards) - covered;
}

export interface Melded { melds: Card[][]; dead: Card[]; points: number }

const pick = (cards: Card[], mask: number) => cards.filter((_, i) => mask & (1 << i));
const isSet = (m: Card[]) => m[0][0] === m[1][0];

/** Cards that could be added to a meld (the ends of a run, or the fourth of a set). */
function extensions(m: Card[]): Card[] {
  if (isSet(m)) return [...SUITS].map((s) => m[0][0] + s).filter((c) => !m.includes(c));
  const r = m.map(rankOf), lo = Math.min(...r), hi = Math.max(...r);
  return [lo - 1, hi + 1].filter((x) => x >= 0 && x < 13).map((x) => RANKS[x] + m[0][1]);
}

/** The best way to meld a hand. Ties go to the one that leaves an opponent the fewest places to lay off. */
export function bestMelds(cards: Card[]): Melded {
  const sorted = [...cards].sort(bySuit);
  let best: Melded | null = null, bestOpen = 0;
  arrangements(allMelds(sorted), (chosen, used) => {
    const dead = pick(sorted, ((1 << sorted.length) - 1) & ~used), p = points(dead);
    if (best && p > best.points) return;
    const melds = chosen.map((m) => pick(sorted, m));
    const open = melds.flatMap(extensions).filter((c) => !cards.includes(c)).length;
    if (!best || p < best.points || open < bestOpen) { best = { melds, dead, points: p }; bestOpen = open; }
  });
  return best!;
}

/** Lays leftover cards on someone else's melds. Runs go first, because one card there can make room for the next. */
function layOff(dead: Card[], onto: Card[][]): { laid: Card[]; dead: Card[] } {
  const melds = onto.map((m) => [...m]), laid: Card[] = [];
  let left = [...dead];
  for (const runs of [true, false]) {
    for (let again = true; again;) {
      again = false;
      for (const m of melds) {
        if (isSet(m) === runs) continue;
        const c = extensions(m).find((x) => left.includes(x));
        if (c) { m.push(c); laid.push(c); left = left.filter((x) => x !== c); again = true; }
      }
    }
  }
  return { laid, dead: left };
}

/** The best the other player can do against a knock: own melds and lay-offs chosen together. */
export function defend(cards: Card[], knockerMelds: Card[][]): Melded & { laid: Card[] } {
  const sorted = [...cards].sort(bySuit);
  let best: (Melded & { laid: Card[] }) | null = null;
  arrangements(allMelds(sorted), (chosen, used) => {
    const r = layOff(pick(sorted, ((1 << sorted.length) - 1) & ~used), knockerMelds), p = points(r.dead);
    if (!best || p < best.points) best = { melds: chosen.map((m) => pick(sorted, m)), laid: r.laid, dead: r.dead, points: p };
  });
  return best!;
}

// ------------------------------------------------------------------ game

/** "first": the opening card is offered to each player in turn before anyone draws. */
export type Step = "first" | "draw" | "discard";
export interface LogEntry { by: Seat; k: "pass" | "take" | "draw" | "discard"; c?: Card } // a card drawn from the deck is never logged
export interface Deal {
  no: number; dealer: Seat;
  hands: [Card[], Card[]]; stock: Card[]; discards: Card[];
  turn: Seat; step: Step;
  mustDraw: boolean;     // both turned the opening card down, so it can't be taken now
  took: Card | null;     // picked up from the pile this turn, so it can't go straight back
  drew: Card | null;     // the newest card in the hand of whoever is to discard
  log: LogEntry[];
}
export interface Shown { melds: Card[][]; laid: Card[]; dead: Card[]; points: number }
export interface DealResult {
  no: number; kind: "knock" | "gin" | "undercut" | "dead";
  knocker: Seat | null; winner: Seat | null; points: number; bonus: number;
  hands: [Shown, Shown]; scores: [number, number]; at: number;
}
export interface GinState {
  v: 1; kind: "gin";
  players: [GinSide, GinSide];
  scores: [number, number];
  phase: "play" | "finished";
  deal: Deal | null;
  results: DealResult[];
  result?: { winner: Seat; reason: "points" | "resigned" };
}

export function newDeal(no: number, dealer: Seat, rng: Rng): Deal {
  const deck = fullDeck();
  for (let i = deck.length - 1; i > 0; i--) { const j = rng(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return {
    no, dealer, hands: [deck.splice(0, HAND), deck.splice(0, HAND)], discards: deck.splice(0, 1), stock: deck,
    turn: other(dealer), step: "first", mustDraw: false, took: null, drew: null, log: [],
  };
}

export function createGin(a: GinSide, b: GinSide, rng: Rng): GinState {
  return { v: 1, kind: "gin", players: [a, b], scores: [0, 0], phase: "play", deal: newDeal(1, rng(2) as Seat, rng), results: [] };
}

export function seatOf(g: GinState, playerId: string): Seat | null {
  return sideId(g.players[0]) === playerId ? 0 : sideId(g.players[1]) === playerId ? 1 : null;
}

function myDeal(g: GinState, seat: Seat, ...steps: Step[]): Deal {
  if (g.phase === "finished" || !g.deal) return fail("This game has finished.");
  if (g.deal.turn !== seat) return fail("It's not your turn.");
  if (!steps.includes(g.deal.step)) return fail(g.deal.step === "discard" ? "You've already drawn. Choose a card to discard." : "Draw a card first.");
  return g.deal;
}

export function pass(g: GinState, seat: Seat) {
  const d = myDeal(g, seat, "first", "draw");
  if (d.step !== "first") fail("You can only pass on the opening card.");
  d.log.push({ by: seat, k: "pass" });
  d.turn = other(seat);
  if (seat === d.dealer) { d.step = "draw"; d.mustDraw = true; }
}

export function take(g: GinState, seat: Seat) {
  const d = myDeal(g, seat, "first", "draw");
  if (d.mustDraw) fail("You both passed on that card. Draw from the deck.");
  const c = d.discards.pop()!;
  d.hands[seat].push(c);
  d.log.push({ by: seat, k: "take", c });
  d.took = d.drew = c;
  d.step = "discard";
}

export function draw(g: GinState, seat: Seat) {
  const d = myDeal(g, seat, "first", "draw");
  if (d.step === "first") fail("Take the opening card or pass.");
  const c = d.stock.pop()!;
  d.hands[seat].push(c);
  d.log.push({ by: seat, k: "draw" });
  d.took = null; d.drew = c; d.mustDraw = false;
  d.step = "discard";
}

/** Checks a discard and returns the ten cards that would be left. */
function without(d: Deal, seat: Seat, c: unknown): Card[] {
  if (typeof c !== "string" || !d.hands[seat].includes(c)) return fail("Choose a card from your hand.");
  if (c === d.took) return fail("You just picked that card up, so you can't put it straight back.");
  return d.hands[seat].filter((x) => x !== c);
}

export function discard(g: GinState, seat: Seat, c: unknown, rng: Rng, now = Date.now()) {
  const d = myDeal(g, seat, "discard");
  d.hands[seat] = without(d, seat, c);
  d.discards.push(c as Card);
  d.log.push({ by: seat, k: "discard", c: c as Card });
  d.took = d.drew = null;
  d.turn = other(seat);
  d.step = "draw";
  if (d.stock.length <= 2) {
    const show = (cards: Card[]): Shown => ({ ...bestMelds(cards), laid: [] });
    endDeal(g, { kind: "dead", knocker: null, winner: null, points: 0, bonus: 0, hands: [show(d.hands[0]), show(d.hands[1])] }, rng, now);
  }
}

export function knock(g: GinState, seat: Seat, c: unknown, rng: Rng, now = Date.now()) {
  const d = myDeal(g, seat, "discard");
  const mine = bestMelds(without(d, seat, c)), them = other(seat);
  if (mine.points > KNOCK_MAX) fail(`You need ${KNOCK_MAX} unmatched points or fewer to knock. That leaves ${mine.points}.`);
  const gin = mine.points === 0;
  const theirs: Shown = gin ? { ...bestMelds(d.hands[them]), laid: [] } : defend(d.hands[them], mine.melds);
  const undercut = !gin && theirs.points <= mine.points;
  const hands = (seat === 0 ? [{ ...mine, laid: [] }, theirs] : [theirs, { ...mine, laid: [] }]) as [Shown, Shown];
  const bonus = gin ? GIN_BONUS : undercut ? UNDERCUT_BONUS : 0;
  endDeal(g, {
    kind: gin ? "gin" : undercut ? "undercut" : "knock", knocker: seat, winner: undercut ? them : seat,
    points: Math.abs(theirs.points - mine.points) + bonus, bonus, hands,
  }, rng, now);
}

/** Records the result and, unless someone has won, deals the next hand straight away so nobody waits. */
function endDeal(g: GinState, r: Omit<DealResult, "no" | "scores" | "at">, rng: Rng, now: number) {
  const d = g.deal!;
  if (r.winner !== null) g.scores[r.winner] += r.points;
  g.results.push({ no: d.no, ...r, scores: [...g.scores], at: now });
  if (r.winner !== null && g.scores[r.winner] >= TARGET) {
    g.phase = "finished";
    g.result = { winner: r.winner, reason: "points" };
    g.deal = null;
  } else {
    g.deal = newDeal(d.no + 1, r.kind === "dead" ? d.dealer : other(d.dealer), rng); // a deal nobody won is dealt again
  }
}

export function resign(g: GinState, seat: Seat) {
  if (g.phase === "finished") fail("This game has finished.");
  g.phase = "finished";
  g.result = { winner: other(seat), reason: "resigned" };
  g.deal = null;
}

/** Cards a player picked up from the pile and still holds. Everyone saw them do it. */
export function knownCards(log: LogEntry[], seat: Seat): Card[] {
  const held: Card[] = [];
  for (const e of log) {
    if (e.by !== seat || !e.c) continue;
    if (e.k === "take") held.push(e.c);
    else if (held.includes(e.c)) held.splice(held.indexOf(e.c), 1);
  }
  return held;
}

/** Plays the computer's turns. It is handed only what a person in its seat could see. */
export function runCpu(g: GinState, rng: Rng, now = Date.now()) {
  for (let i = 0; i < 40 && g.deal; i++) {
    const d = g.deal, seat = d.turn;
    if (!isCpu(g.players[seat])) return;
    const spot = {
      hand: d.hands[seat], discards: d.discards, theirs: knownCards(d.log, other(seat)),
      turns: d.log.filter((e) => e.by === seat && e.k === "discard").length, stock: d.stock.length,
    };
    if (d.step === "discard") {
      const { card, knock: stop } = chooseDiscard(spot, d.took);
      if (stop) knock(g, seat, card, rng, now); else discard(g, seat, card, rng, now);
    } else if (!d.mustDraw && wantsUpcard(spot, d.discards[d.discards.length - 1])) take(g, seat);
    else if (d.step === "first") pass(g, seat);
    else draw(g, seat);
  }
}

// ------------------------------------------------------------------ words

type Names = [string, string];
const low = (n: string) => (n === "You" ? "you" : n);

/** What the last player to act did in their latest turn. */
export function describeLast(log: LogEntry[], names: Names): string | null {
  const last = log[log.length - 1];
  if (!last) return null;
  const who = names[last.by];
  if (last.k === "pass") return `${who} passed on the opening card.`;
  if (last.k === "draw") return `${who} drew from the deck.`;
  if (last.k === "take") return `${who} took the ${cardText(last.c!)}.`;
  const got = log[log.length - 2];
  return `${who} ${got?.k === "take" ? `took the ${cardText(got.c!)}` : "drew from the deck"} and discarded the ${cardText(last.c!)}.`;
}

export function describeDeal(r: DealResult, names: Names): string {
  if (r.kind === "dead" || r.winner === null || r.knocker === null) return "The deck ran out, so no one scored.";
  const who = names[r.winner], pts = `${r.points} point${r.points === 1 ? "" : "s"}`;
  if (r.kind === "gin") return `${who} went gin and won ${pts}.`;
  if (r.kind === "undercut") return `${who} undercut ${low(names[r.knocker])} and won ${pts}.`;
  return `${who} knocked with ${r.hands[r.knocker].points} and won ${pts}.`;
}

export function describeEnd(g: Pick<GinState, "players" | "scores" | "result">): string {
  if (!g.result) return "";
  const w = g.result.winner, l = other(w);
  return g.result.reason === "resigned" ? `${g.players[l].name} resigned. ${g.players[w].name} wins.`
    : `${g.players[w].name} wins, ${g.scores[w]} to ${g.scores[l]}.`;
}

// ------------------------------------------------------------------ view

export interface GinView {
  id: string; version: number; kind: "gin";
  mySeat: Seat; players: [GinSide, GinSide]; scores: [number, number];
  phase: GinState["phase"]; myTurn: boolean; result?: GinState["result"];
  deal: null | {
    no: number; dealer: Seat; turn: Seat; step: Step; mustDraw: boolean;
    hand: Card[] | null;             // yours; null for people watching
    drew: Card | null;               // your newest card
    took: Card | null;
    counts: [number, number]; stock: number; discards: Card[];
    known: [Card[], Card[]];
    log: LogEntry[];
  };
  results: DealResult[];
  spectator?: true;
}

/** What one person may see. Anyone who isn't playing gets neither hand. */
export function ginViewFor(g: GinState, playerId: string, id: string, version: number): GinView {
  const seat = seatOf(g, playerId), d = g.deal;
  return {
    id, version, kind: "gin", mySeat: seat ?? 0, players: g.players, scores: g.scores, phase: g.phase, result: g.result,
    myTurn: !!d && d.turn === seat,
    deal: d && {
      no: d.no, dealer: d.dealer, turn: d.turn, step: d.step, mustDraw: d.mustDraw,
      hand: seat === null ? null : d.hands[seat],
      drew: d.turn === seat ? d.drew : null, took: d.took,
      counts: [d.hands[0].length, d.hands[1].length], stock: d.stock.length, discards: d.discards,
      known: [knownCards(d.log, 0), knownCards(d.log, 1)], log: d.log,
    },
    results: g.results,
    ...(seat === null ? { spectator: true as const } : {}),
  };
}
