/**
 * Texas Hold'em: one no-limit cash table per room, for play chips only.
 * Pure rules, no I/O. The server holds the deck and everyone's cards; `pokerViewFor` hides them.
 */
import { decide, type Choice, type Spot } from "./pokerbot";

export type Rng = (n: number) => number;
export const SMALL_BLIND = 5;
export const BIG_BLIND = 10;
export const MAX_BUY_IN = 2000;
export const MIN_BUY_IN = 200;
export const MAX_SEATS = 8;
export const BANKROLL = 1_000_000;
/** How long someone can hold up a hand before others may fold for them. */
export const STALL_MS = 60_000;

export type Card = string; // "As", "Td"
const RANKS = "23456789TJQKA";
const STREETS = ["Pre-flop", "Flop", "Turn", "River"];

export class PokerError extends Error {}
const fail = (m: string): never => { throw new PokerError(m); };

export interface Account { id: string; name: string; balance: number; granted: number; hands: number; resets: number;
  seen?: number; played?: number; // hands dealt and hands chosen to play, so the computer can tell loose players from careful ones
}
export interface Seat {
  id: string; name: string; stack: number;
  sitOut: boolean;   // skipped when the next hand is dealt
  leaving: boolean;  // gets up when this hand is over
  topUp: number;     // chips to add when this hand is over
}
export interface HandPlayer {
  seat: number; id: string; name: string; start: number;
  hole: [Card, Card];
  put: number;       // chips put in over the whole hand
  bet: number;       // chips put in on this street
  folded: boolean; allIn: boolean;
  acted: boolean;    // has acted since the last full raise
  last: string;
  shown: boolean;
}
export type ActionKind = "small" | "big" | "fold" | "check" | "call" | "bet" | "raise" | "back";
export interface LogEntry { st: number; id: string; k: ActionKind; n?: number; allIn?: boolean; by?: string }
export interface Win { id: string; amount: number; hand?: string }
export interface Pot { amount: number; ids: string[] }
export interface Hand {
  no: number; button: number; sb: number; bb: number; // seats
  deck: Card[]; board: Card[]; street: number;
  players: HandPlayer[];
  currentBet: number; minRaise: number;
  toAct: number | null; // index into players
  seq: number;          // goes up with every action, so a stale tap is never applied
  actAt: number; at: number;
  over: boolean; showdown: boolean;
  ran?: number; // shared cards still to come when the betting ended (an all-in)
  wins: Win[];
  log: LogEntry[];
}
export interface PokerState {
  handNo: number; button: number;
  seats: (Seat | null)[];
  accounts: Record<string, Account>;
  hand: Hand | null;
  calledAt?: number; nudgedAt?: number;
  changedAt?: number; // when someone last sat down, came back or bought chips between hands
}

export const newTable = (): PokerState => ({ handNo: 0, button: -1, seats: Array(MAX_SEATS).fill(null), accounts: {}, hand: null });

// ------------------------------------------------------------------ hand values

const RANK_NAME = ["Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Jack", "Queen", "King", "Ace"];
const plural = (r: number) => (RANK_NAME[r] === "Six" ? "Sixes" : `${RANK_NAME[r]}s`);
const rankOf = (c: Card) => RANKS.indexOf(c[0]);

/** Highest card of the best straight in a set of ranks, or -1. The ace also plays low. */
function straightHigh(ranks: Set<number>): number {
  for (let hi = 12; hi >= 3; hi--) {
    if ([0, 1, 2, 3, 4].every((d) => ranks.has(hi - d === -1 ? 12 : hi - d))) return hi;
  }
  return -1;
}

export interface HandValue { score: number[]; name: string }

/** Best five-card hand from 2 to 7 cards. */
export function evaluate(cards: Card[]): HandValue {
  const counts = Array(13).fill(0) as number[];
  const suits: Record<string, number[]> = {};
  for (const c of cards) { counts[rankOf(c)]++; (suits[c[1]] ??= []).push(rankOf(c)); }
  const byCount = (n: number) => counts.map((x, r) => (x >= n ? r : -1)).filter((r) => r >= 0).reverse();
  const kick = (n: number, not: number[]) => byCount(1).filter((r) => !not.includes(r)).slice(0, n);
  const flush = Object.values(suits).find((s) => s.length >= 5)?.sort((a, b) => b - a);
  if (flush) {
    const hi = straightHigh(new Set(flush));
    if (hi >= 0) return { score: [8, hi], name: hi === 12 ? "Royal flush" : `Straight flush, ${RANK_NAME[hi]} high` };
  }
  const quads = byCount(4)[0];
  if (quads !== undefined) return { score: [7, quads, ...kick(1, [quads])], name: `Four of a kind, ${plural(quads)}` };
  const trips = byCount(3), pairs = byCount(2);
  const under = pairs.find((r) => r !== trips[0]);
  if (trips.length && under !== undefined) return { score: [6, trips[0], under], name: `Full house, ${plural(trips[0])} over ${plural(under)}` };
  if (flush) return { score: [5, ...flush.slice(0, 5)], name: `Flush, ${RANK_NAME[flush[0]]} high` };
  const st = straightHigh(new Set(byCount(1)));
  if (st >= 0) return { score: [4, st], name: `Straight, ${RANK_NAME[st]} high` };
  if (trips.length) return { score: [3, trips[0], ...kick(2, [trips[0]])], name: `Three of a kind, ${plural(trips[0])}` };
  if (pairs.length >= 2) {
    const two = pairs.slice(0, 2);
    return { score: [2, ...two, ...kick(1, two)], name: `Two pair, ${plural(two[0])} and ${plural(two[1])}` };
  }
  if (pairs.length) return { score: [1, pairs[0], ...kick(3, pairs)], name: `Pair of ${plural(pairs[0])}` };
  const high = kick(5, []);
  return { score: [0, ...high], name: `${RANK_NAME[high[0]]} high` };
}

export function compareHands(a: HandValue, b: HandValue): number {
  for (let i = 0; i < Math.max(a.score.length, b.score.length); i++) {
    const d = (a.score[i] ?? -1) - (b.score[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

// ------------------------------------------------------------------ the table

export const running = (t: PokerState): t is PokerState & { hand: Hand } => !!t.hand && !t.hand.over;
export const seatOf = (t: PokerState, id: string) => t.seats.findIndex((s) => s?.id === id);
const inHand = (t: PokerState, id: string) => running(t) && t.hand.players.some((p) => p.id === id);
const mySeat = (t: PokerState, id: string): Seat => t.seats[seatOf(t, id)] ?? fail("You're not at the table.");

export function accountOf(t: PokerState, id: string, name: string): Account {
  const a = (t.accounts[id] ??= { id, name, balance: BANKROLL, granted: BANKROLL, hands: 0, resets: 0 });
  a.name = name;
  return a;
}

const whole = (n: unknown): number => (typeof n === "number" && Number.isSafeInteger(n) ? n : fail("Enter a whole number of chips."));

export function sit(t: PokerState, id: string, name: string, amount: unknown) {
  const n = whole(amount);
  if (seatOf(t, id) >= 0) fail("You're already at the table.");
  const acc = accountOf(t, id, name);
  if (n < MIN_BUY_IN || n > MAX_BUY_IN) fail(`Buy in for ${MIN_BUY_IN} to ${MAX_BUY_IN.toLocaleString("en")} chips.`);
  if (n > acc.balance) fail("You don't have that many chips.");
  const free = t.seats.findIndex((s) => !s);
  if (free < 0) fail("The table is full.");
  acc.balance -= n;
  t.seats[free] = { id, name, stack: n, sitOut: false, leaving: false, topUp: 0 };
  settle(t);
}

/** Between hands, give people a moment after each arrival before the cards go out. */
const settle = (t: PokerState) => { if (!running(t)) t.changedAt = Date.now(); };

function doTopUp(t: PokerState, s: Seat) {
  const acc = t.accounts[s.id];
  const n = Math.max(0, Math.min(s.topUp, MAX_BUY_IN - s.stack, acc.balance));
  acc.balance -= n;
  s.stack += n;
  s.topUp = 0;
}

/** Adds chips up to the table maximum: now if you're between hands, otherwise as soon as this one ends. */
export function topUp(t: PokerState, id: string, amount: unknown) {
  const n = whole(amount);
  const s = mySeat(t, id);
  if (n < 1) fail("Enter how many chips to add.");
  if (s.stack + n > MAX_BUY_IN) fail(`You can top up to ${MAX_BUY_IN.toLocaleString("en")} at most.`);
  if (n > t.accounts[id].balance) fail("You don't have that many chips.");
  s.topUp = n;
  if (!inHand(t, id)) { doTopUp(t, s); settle(t); }
}

function cashOut(t: PokerState, i: number) {
  const s = t.seats[i]!;
  t.accounts[s.id].balance += s.stack;
  t.seats[i] = null;
}

/** Gets up straight away between hands; during a hand you leave when it ends. */
export function leave(t: PokerState, id: string) {
  const s = mySeat(t, id);
  if (inHand(t, id)) s.leaving = true;
  else { cashOut(t, seatOf(t, id)); if (!running(t)) tidyCpus(t); }
}

/** "I'm staying after all", or back from sitting out. */
export function stay(t: PokerState, id: string) { const s = mySeat(t, id); s.leaving = false; s.sitOut = false; settle(t); }
export function sitOut(t: PokerState, id: string) { mySeat(t, id).sitOut = true; }

/** Out of chips: a fresh million, counted on the leaderboard. */
export function resetBankroll(t: PokerState, id: string, name: string) {
  const acc = accountOf(t, id, name);
  if (seatOf(t, id) >= 0 || acc.balance >= MIN_BUY_IN) fail("You still have chips to play with.");
  acc.balance += BANKROLL;
  acc.granted += BANKROLL;
  acc.resets++;
}

/** Someone was removed from the room: fold them and give their chips back. */
export function remove(t: PokerState, id: string, now = Date.now()) {
  if (seatOf(t, id) < 0) return;
  if (inHand(t, id)) {
    mySeat(t, id).leaving = true;
    const i = t.hand!.players.findIndex((p) => p.id === id);
    if (!t.hand!.players[i].folded) foldPlayer(t, i, now);
  } else { cashOut(t, seatOf(t, id)); if (!running(t)) tidyCpus(t); }
}

// ------------------------------------------------------------------ computer players

const CPU_NAMES = ["Chip", "Dot", "Max"];
export const MAX_CPUS = CPU_NAMES.length;
/** Long enough to look like a moment's thought. */
export const CPU_DELAY_MS = 1000;
export const isCpu = (id: string) => id.startsWith("cpu:");
const cpuId = (name: string) => `cpu:${name.toLowerCase()}`;

/** Anyone sitting at the table can add a computer player; it buys in for the maximum. */
export function addCpu(t: PokerState, by: string) {
  mySeat(t, by);
  const name = CPU_NAMES.find((n) => seatOf(t, cpuId(n)) < 0) ?? fail(`There can be up to ${MAX_CPUS} computer players.`);
  sit(t, cpuId(name), name, Math.min(MAX_BUY_IN, fundCpu(t, cpuId(name), name).balance));
}

export function removeCpu(t: PokerState, by: string, id: unknown) {
  mySeat(t, by);
  if (typeof id !== "string" || !isCpu(id)) return fail("That isn't a computer player.");
  leave(t, id);
}

function fundCpu(t: PokerState, id: string, name: string): Account {
  const acc = accountOf(t, id, name);
  if (acc.balance < MAX_BUY_IN) { acc.balance += BANKROLL; acc.granted += BANKROLL; acc.resets++; }
  return acc;
}

/** Computer players top themselves up, and don't sit on alone once everyone else has gone. */
function tidyCpus(t: PokerState) {
  const people = t.seats.some((s) => s && !isCpu(s.id));
  t.seats.forEach((s, i) => {
    if (!s || !isCpu(s.id)) return;
    if (!people) return cashOut(t, i);
    if (s.stack < MAX_BUY_IN / 2) { fundCpu(t, s.id, s.name); s.topUp = MAX_BUY_IN - s.stack; doTopUp(t, s); }
  });
}

/** Everything the player to act is entitled to know, and nothing else. */
export function spotFor(t: PokerState): Spot {
  const h = t.hand!, me = h.toAct!;
  return {
    hole: h.players[me].hole, board: h.board, street: h.street, bigBlind: BIG_BLIND, me, currentBet: h.currentBet, legal: legal(t)!,
    button: h.players.findIndex((p) => p.seat === h.button),
    players: h.players.map((p) => {
      const a = t.accounts[p.id];
      return {
        id: p.id, folded: p.folded, allIn: p.allIn, stack: t.seats[p.seat]!.stack, bet: p.bet,
        loose: ((a.played ?? 0) + 15 * 0.4) / ((a.seen ?? 0) + 15), // assume average until we've seen them play
      };
    }),
    log: h.log,
  };
}

export const cpuToAct = (t: PokerState): boolean => running(t) && t.hand.toAct !== null && isCpu(t.hand.players[t.hand.toAct].id);
export const cpuDue = (t: PokerState, now: number): boolean => cpuToAct(t) && now - t.hand!.actAt >= CPU_DELAY_MS;

export function playCpu(t: PokerState, rng: Rng, now = Date.now()) {
  const h = t.hand!, id = h.players[h.toAct!].id;
  const c: Choice = decide(spotFor(t), rng);
  act(t, id, { ...c, seq: h.seq }, now);
}

// ------------------------------------------------------------------ playing a hand

const canDeal = (s: Seat | null): s is Seat => !!s && s.stack > 0 && !s.sitOut && !s.leaving;
export const readyCount = (t: PokerState) => t.seats.filter(canDeal).length;

function nextSeat(t: PokerState, from: number): number {
  for (let d = 1; d <= MAX_SEATS; d++) {
    const i = (from + d + MAX_SEATS) % MAX_SEATS;
    if (canDeal(t.seats[i])) return i;
  }
  return fail("Two players are needed to deal.");
}

/**
 * When the next hand deals itself: a few seconds after the last one, longer after a showdown and
 * while an all-in is still being turned over. Null if there's no one to deal to.
 */
export function dealAt(t: PokerState): number | null {
  if (running(t) || readyCount(t) < 2 || !t.seats.some((s) => canDeal(s) && !isCpu(s.id))) return null;
  const h = t.hand, ran = h?.ran ?? 0;
  const after = h ? h.actAt + (h.showdown ? 6000 : 3500) + Math.min(ran, 2) * 1300 + (ran > 2 ? 700 : 0) : 0;
  return Math.max(after, (t.changedAt ?? 0) + 5000);
}

export function deal(t: PokerState, id: string, afterHand: unknown, rng: Rng, now = Date.now()) {
  mySeat(t, id);
  if (running(t)) fail("This hand isn't over yet.");
  if (afterHand !== t.handNo) fail("The next hand has already been dealt.");
  if (readyCount(t) < 2) fail("Two players with chips are needed to deal.");
  const deck: Card[] = [];
  for (const s of "shdc") for (const r of RANKS) deck.push(r + s);
  for (let i = deck.length - 1; i > 0; i--) { const j = rng(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }

  const button = t.button = nextSeat(t, t.button);
  const sb = readyCount(t) === 2 ? button : nextSeat(t, button); // heads-up, the dealer posts the small blind
  const bb = nextSeat(t, sb);
  const players: HandPlayer[] = t.seats.flatMap((s, seat) => (canDeal(s) ? [{
    seat, id: s.id, name: s.name, start: s.stack, hole: [deck.pop()!, deck.pop()!] as [Card, Card],
    put: 0, bet: 0, folded: false, allIn: false, acted: false, last: "", shown: false,
  }] : []));
  t.handNo++;
  const h: Hand = t.hand = {
    no: t.handNo, button, sb, bb, deck, board: [], street: 0, players, currentBet: BIG_BLIND, minRaise: BIG_BLIND,
    toAct: null, seq: 0, actAt: now, at: now, over: false, showdown: false, wins: [], log: [],
  };
  for (const p of players) { const a = t.accounts[p.id]; a.hands++; a.seen = (a.seen ?? 0) + 1; }
  const at = (seat: number) => players.findIndex((p) => p.seat === seat);
  pay(t, h, at(sb), SMALL_BLIND, "small");
  pay(t, h, at(bb), BIG_BLIND, "big");
  moveOn(t, at(bb), now);
}

function pay(t: PokerState, h: Hand, i: number, amount: number, k: ActionKind) {
  const p = h.players[i], s = t.seats[p.seat]!;
  const n = Math.min(amount, s.stack);
  s.stack -= n; p.put += n; p.bet += n;
  if (s.stack === 0) p.allIn = true;
  p.last = k === "small" ? "Small blind" : k === "big" ? "Big blind" : k === "call" ? "Call" : k === "bet" ? `Bet ${p.bet}` : `Raise to ${p.bet}`;
  if (p.allIn) p.last = "All in";
  h.log.push({ st: h.street, id: p.id, k, n: k === "raise" ? p.bet : n, ...(p.allIn ? { allIn: true } : {}) });
}

const live = (h: Hand) => h.players.filter((p) => !p.folded);

/** Next player who still has to act on this street, or null when the betting is done. */
function nextToAct(h: Hand, from: number): number | null {
  const able = live(h).filter((p) => !p.allIn);
  if (able.length === 0) return null;
  // Nobody left to bet against, and nothing left to match.
  if (able.length === 1 && able[0].bet >= Math.max(...live(h).filter((p) => p !== able[0]).map((p) => p.bet))) return null;
  for (let d = 1; d <= h.players.length; d++) {
    const i = (from + d) % h.players.length;
    const p = h.players[i];
    if (!p.folded && !p.allIn && (!p.acted || p.bet < h.currentBet)) return i;
  }
  return null;
}

function moveOn(t: PokerState, from: number, now: number) {
  const h = t.hand!;
  h.seq++;
  h.actAt = now;
  h.toAct = null;
  h.ran = 0;
  if (live(h).length === 1) return finish(t, now);
  h.toAct = nextToAct(h, from);
  while (h.toAct === null) {
    if (h.street === 3) return finish(t, now);
    h.street++;
    for (let n = h.street === 1 ? 3 : 1; n > 0; n--) { h.board.push(h.deck.pop()!); h.ran++; }
    for (const p of h.players) { p.bet = 0; p.acted = false; if (!p.folded && !p.allIn) p.last = ""; }
    h.currentBet = 0;
    h.minRaise = BIG_BLIND;
    h.toAct = nextToAct(h, h.players.findIndex((p) => p.seat === h.button));
  }
}

export interface Legal { call: number; canRaise: boolean; minTo: number; maxTo: number; pot: number }

/** What the player to act may do. `minTo`/`maxTo` are totals for this street. */
export function legal(t: PokerState): Legal | null {
  if (!running(t) || t.hand.toAct === null) return null;
  const h = t.hand, p = h.players[h.toAct!], stack = t.seats[p.seat]!.stack;
  const owed = Math.max(0, h.currentBet - p.bet);
  const maxTo = p.bet + stack;
  // A short all-in doesn't let someone who has already acted raise again.
  const open = !p.acted || owed >= h.minRaise;
  const rival = live(h).some((o) => o !== p && !o.allIn);
  return {
    call: Math.min(owed, stack), canRaise: open && rival && maxTo > h.currentBet,
    minTo: Math.min(h.currentBet + h.minRaise, maxTo), maxTo, pot: h.players.reduce((n, o) => n + o.put, 0),
  };
}

function foldPlayer(t: PokerState, i: number, now: number, by?: string) {
  const h = t.hand!, p = h.players[i];
  const turn = h.toAct === i;
  p.folded = true;
  p.last = "Fold";
  h.log.push({ st: h.street, id: p.id, k: "fold", ...(by ? { by } : {}) });
  if (turn || live(h).length === 1) moveOn(t, i, now);
  else if (nextToAct(h, h.toAct! - 1 + h.players.length) === null) moveOn(t, i, now);
}

function turnOf(t: PokerState, seq: unknown): number {
  if (!running(t) || t.hand.toAct === null) return fail("There's nothing to act on right now.");
  if (seq !== t.hand.seq) fail("The table has moved on. Have another look.");
  return t.hand.toAct!;
}

export function act(t: PokerState, id: string, a: { do: unknown; to?: unknown; seq: unknown }, now = Date.now()) {
  const i = turnOf(t, a.seq);
  const h = t.hand!, p = h.players[i];
  let paid = false; // first time they choose to put chips in before the flop
  if (p.id !== id) fail("It's not your turn.");
  const l = legal(t)!;
  if (h.street === 0 && (a.do === "raise" || a.do === "call") && !h.log.some((e) => e.id === id && (e.k === "call" || e.k === "raise"))) {
    paid = true;
  }
  if (a.do === "fold") return foldPlayer(t, i, now);
  if (a.do === "check") {
    if (l.call > 0) fail(`It's ${l.call} to call.`);
    p.last = "Check";
    h.log.push({ st: h.street, id, k: "check" });
  } else if (a.do === "call") {
    if (l.call === 0) fail("There's nothing to call.");
    pay(t, h, i, l.call, "call");
  } else if (a.do === "raise") {
    const to = whole(a.to);
    if (!l.canRaise) fail("You can't raise here.");
    if (to > l.maxTo) fail("You don't have that many chips.");
    if (to < l.minTo) fail(`The smallest raise is to ${l.minTo}.`);
    const by = to - h.currentBet;
    const first = h.currentBet === 0;
    pay(t, h, i, to - p.bet, first ? "bet" : "raise");
    if (by >= h.minRaise) { h.minRaise = by; for (const o of h.players) o.acted = false; }
    h.currentBet = to;
  } else fail("Unknown action.");
  if (paid) t.accounts[id].played = (t.accounts[id].played ?? 0) + 1;
  p.acted = true;
  moveOn(t, i, now);
}

/** After a minute, anyone else at the table can check or fold for someone who has drifted off. */
export function actForAbsent(t: PokerState, by: string, byName: string, seq: unknown, now = Date.now()) {
  mySeat(t, by);
  const i = turnOf(t, seq);
  const h = t.hand!, p = h.players[i];
  if (p.id === by) fail("It's your turn.");
  if (isCpu(p.id)) fail("The computer is about to play.");
  if (now - h.actAt < STALL_MS) fail("Give them a little longer.");
  t.seats[p.seat]!.sitOut = true;
  if (legal(t)!.call > 0) return foldPlayer(t, i, now, byName);
  p.last = "Check";
  p.acted = true;
  h.log.push({ st: h.street, id: p.id, k: "check", by: byName });
  moveOn(t, i, now);
}

/** Main pot and side pots, by how much each player still in could match. */
export function potsOf(players: Pick<HandPlayer, "id" | "put" | "folded">[]): Pot[] {
  const levels = [...new Set(players.filter((p) => !p.folded).map((p) => p.put))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  levels.forEach((lv, k) => {
    const top = k === levels.length - 1 ? Infinity : lv; // chips from someone who folded above everyone else stay in
    const amount = players.reduce((n, p) => n + Math.max(0, Math.min(p.put, top) - prev), 0);
    const ids = players.filter((p) => !p.folded && p.put >= lv).map((p) => p.id);
    if (amount) pots.push({ amount, ids });
    prev = lv;
  });
  return pots;
}

function finish(t: PokerState, now: number) {
  const h = t.hand!;
  const alive = live(h);
  // Give back whatever nobody matched.
  const [top, second] = [...h.players].sort((a, b) => b.put - a.put);
  if (!top.folded && top.put > second.put) {
    const n = top.put - second.put;
    top.put -= n;
    t.seats[top.seat]!.stack += n;
    h.log.push({ st: h.street, id: top.id, k: "back", n });
  }
  h.showdown = alive.length > 1;
  const value = new Map(h.showdown ? alive.map((p) => [p.id, evaluate([...p.hole, ...h.board])]) : []);
  const won = new Map<string, number>();
  const start = h.players.findIndex((p) => p.seat === h.button);
  const order = h.players.map((_, d) => h.players[(start + 1 + d) % h.players.length]);
  for (const pot of potsOf(h.players)) {
    const inPot = order.filter((p) => pot.ids.includes(p.id));
    const best = inPot.filter((p) => inPot.every((o) => !h.showdown || compareHands(value.get(p.id)!, value.get(o.id)!) >= 0));
    const share = Math.floor(pot.amount / best.length);
    let odd = pot.amount - share * best.length; // odd chips go to the first winners left of the dealer
    for (const p of best) { won.set(p.id, (won.get(p.id) ?? 0) + share + (odd > 0 ? 1 : 0)); odd--; }
  }
  for (const p of order) {
    const amount = won.get(p.id);
    if (!amount) continue;
    t.seats[p.seat]!.stack += amount;
    if (h.showdown) p.shown = true; // winners must show; losers can choose to
    h.wins.push({ id: p.id, amount, ...(h.showdown ? { hand: value.get(p.id)!.name } : {}) });
  }
  h.over = true;
  h.toAct = null;
  h.actAt = now;
  t.seats.forEach((s, i) => {
    if (!s) return;
    if (s.leaving) cashOut(t, i);
    else if (s.topUp) doTopUp(t, s);
  });
  tidyCpus(t);
}

/** Show your cards after the hand, until the next one is dealt. */
export function show(t: PokerState, id: string) {
  const p = t.hand?.over ? t.hand.players.find((x) => x.id === id) : undefined;
  if (!p) return fail("There's nothing to show right now.");
  p.shown = true;
}

// ------------------------------------------------------------------ history

export interface HandRecord {
  no: number; at: number; board: Card[]; showdown: boolean; wins: Win[]; log: LogEntry[];
  players: { id: string; name: string; hole: Card[] | null; put: number; folded: boolean; shown: boolean; button: boolean; net: number }[];
}

/** The finished hand, with every card. Always pass through `historyFor` before it leaves the server. */
export function recordOf(h: Hand): HandRecord {
  return {
    no: h.no, at: h.at, board: h.board, showdown: h.showdown, wins: h.wins, log: h.log,
    players: h.players.map((p) => ({
      id: p.id, name: p.name, hole: p.hole, put: p.put, folded: p.folded, shown: p.shown, button: p.seat === h.button,
      net: (h.wins.find((w) => w.id === p.id)?.amount ?? 0) - p.put,
    })),
  };
}

export function historyFor(r: HandRecord, id: string): HandRecord {
  return { ...r, players: r.players.map((p) => ({ ...p, hole: p.id === id || p.shown ? p.hole : null })) };
}

export const streetName = (n: number) => STREETS[n];

export function describeLog(e: LogEntry, name: string): string {
  const what =
    e.k === "small" ? `posts the small blind, ${e.n}` : e.k === "big" ? `posts the big blind, ${e.n}`
    : e.k === "fold" ? "folds" : e.k === "check" ? "checks" : e.k === "call" ? `calls ${e.n}`
    : e.k === "bet" ? `bets ${e.n}` : e.k === "raise" ? `raises to ${e.n}` : `takes back ${e.n} that nobody matched`;
  return `${name} ${what}${e.allIn ? ", all in" : ""}${e.by ? ` (${e.by} acted for them)` : ""}`;
}

// ------------------------------------------------------------------ what one person may see

export interface SeatView {
  id: string; name: string; stack: number; sitOut: boolean; leaving: boolean; topUp: number; seat: number;
  dealt: boolean; folded: boolean; allIn: boolean; bet: number; last: string; cards: Card[] | null; won: number;
}
export interface PokerView {
  version: number; me: string; handNo: number; ready: number;
  dealIn: number | null; // milliseconds until the next hand deals itself
  seats: SeatView[]; // in table order
  hand: null | {
    no: number; board: Card[]; street: number; over: boolean; showdown: boolean; pot: number; pots: Pot[];
    button: number; toAct: string | null; seq: number; waited: number; wins: (Win & { name: string })[];
    log: LogEntry[]; names: Record<string, string>; myCards: Card[] | null; iShowed: boolean; iFolded: boolean;
  };
  legal: Legal | null; // only on your turn
  account: { balance: number; canReset: boolean };
  leaders: { id: string; name: string; profit: number; hands: number; resets: number; total: number }[];
}

export function pokerViewFor(t: PokerState, id: string, version: number, now = Date.now()): PokerView {
  const h = t.hand;
  const mine = h?.players.find((p) => p.id === id);
  const seated = seatOf(t, id) >= 0;
  const stackOf = (a: string) => {
    const s = t.seats[seatOf(t, a)];
    // During a hand, count chips already bet, so the leaderboard doesn't give anything away or jump about.
    return s ? s.stack + (h && !h.over ? h.players.find((p) => p.id === a)?.put ?? 0 : 0) : 0;
  };
  const acc = t.accounts[id];
  const balance = acc?.balance ?? BANKROLL;
  return {
    version, me: id, handNo: t.handNo, ready: readyCount(t),
    dealIn: dealAt(t) === null ? null : Math.max(0, dealAt(t)! - now),
    seats: t.seats.flatMap((s, seat) => {
      if (!s) return [];
      const p = h?.players.find((x) => x.id === s.id && x.seat === seat);
      return [{
        ...s, seat, dealt: !!p, folded: !!p?.folded, allIn: !!p?.allIn && !h!.over, bet: h!?.over ? 0 : p?.bet ?? 0, last: p?.last ?? "",
        cards: p && (p.id === id || p.shown) ? p.hole : null,
        won: h?.over ? h.wins.find((w) => w.id === s.id)?.amount ?? 0 : 0,
      }];
    }),
    hand: h ? {
      no: h.no, board: h.board, street: h.street, over: h.over, showdown: h.showdown,
      pot: h.players.reduce((n, p) => n + p.put, 0), // Side pots only exist once a street's bets are matched, so leave out the current street.
      pots: potsOf(h.players.map((p) => ({ ...p, put: h.over ? p.put : p.put - p.bet }))), button: h.button,
      toAct: h.toAct === null ? null : h.players[h.toAct].id, seq: h.seq, waited: now - h.actAt,
      wins: h.wins.map((w) => ({ ...w, name: h.players.find((p) => p.id === w.id)!.name })), log: h.log,
      names: Object.fromEntries(h.players.map((p) => [p.id, p.name])),
      myCards: mine?.hole ?? null, iShowed: !!mine?.shown, iFolded: !!mine?.folded,
    } : null,
    legal: h && h.toAct !== null && h.players[h.toAct].id === id ? legal(t) : null,
    account: { balance, canReset: !seated && balance < MIN_BUY_IN },
    leaders: Object.values(t.accounts).map((a) => {
      const total = a.balance + stackOf(a.id);
      return { id: a.id, name: a.name, profit: total - a.granted, hands: a.hands, resets: a.resets, total };
    }).sort((a, b) => b.profit - a.profit),
  };
}
