/**
 * Indian rummy (13 cards) for 2 to 6 players over a fixed number of deals; the lowest total wins.
 * Pure rules, no I/O. The server holds the deck and every hand; `rummyViewFor` hides them. Hands are
 * always grouped in the player's best interest, so nobody can make a wrong declaration.
 */
import { chooseDiscard, shouldDrop, wantsOpen } from "./rummybot";

/** Rank, suit and which deck it came from: "Th2". The two printed jokers are "*j1" and "*j2". */
export type Card = string;
export type Rng = (n: number) => number;
export type RummySide = { id: string; name: string } | { cpu: true; name: string };

export const HAND = 13;
export const MAX_PLAYERS = 6;
export const MAX_CPUS = 3;
export const CPU_NAMES = ["Chip", "Dot", "Max"];
export const DEAL_CHOICES = [1, 3, 6] as const;
export const MAX_POINTS = 80;
export const FIRST_DROP = 20;
export const LATER_DROP = 40;
/** Computer turns played in one go, so a single request never does too much work. */
export const CPU_TURNS = 4;
const RANKS = "A23456789TJQK";
const SUITS = "shdc";

export class RummyError extends Error {}
const fail = (m: string): never => { throw new RummyError(m); };

export const isCpu = (s: RummySide): s is { cpu: true; name: string } => "cpu" in s;
export const sideId = (s: RummySide) => (isCpu(s) ? null : s.id);
export const isPrinted = (c: Card) => c[0] === "*";
/** Is this card a joker in this deal: printed, or of the wild rank? */
export const isJoker = (c: Card, wild: string) => c[0] === "*" || c[0] === wild;
export const rankOf = (c: Card) => RANKS.indexOf(c[0]);
/** Aces and faces are 10, jokers nothing. */
export const valueOf = (c: Card, wild: string) => (isJoker(c, wild) ? 0 : c[0] === "A" ? 10 : Math.min(rankOf(c) + 1, 10));
const SYMBOL: Record<string, string> = { s: "\u2660\uFE0E", h: "\u2665\uFE0E", d: "\u2666\uFE0E", c: "\u2663\uFE0E" };
export const rankText = (r: string) => (r === "T" ? "10" : r);
export const cardText = (c: Card) => (isPrinted(c) ? "joker" : rankText(c[0]) + SYMBOL[c[1]]);
export const bySuit = (a: Card, b: Card) =>
  Number(isPrinted(a)) - Number(isPrinted(b)) || SUITS.indexOf(a[1]) - SUITS.indexOf(b[1]) || rankOf(a) - rankOf(b) || (a < b ? -1 : 1);
export const fullDeck = (): Card[] =>
  [1, 2].flatMap((n) => [...[...SUITS].flatMap((s) => [...RANKS].map((r) => r + s + n)), `*j${n}`]);

// ------------------------------------------------------------------ grouping a hand

export interface Meld { kind: "pure" | "seq" | "set"; cards: Card[]; counts: boolean }
export interface Arranged {
  points: number;    // what the hand would cost right now, at most 80
  valid: boolean;    // every card grouped by the rules: ready to declare
  pure: boolean; second: boolean; // has a pure sequence; has another sequence as well
  melds: Meld[];     // `counts: false` marks groups that are worth nothing until the sequences are there
  dead: Card[];      // cards in no group
}

interface Part { mask: number; need: number; seq: boolean; lo: number; hi: number }
interface Found { cost: number; part: Part | null } // part null: leave the first card out
const bits = (n: number) => { let c = 0; for (; n; n &= n - 1) c++; return c; };

/**
 * Finds the grouping that costs least. The pure sequence is tried every possible way; the rest is an
 * exact search in which jokers are just a number. A joker never needs to stand where the real card is in
 * hand, because swapping the two gives an equally good hand, and that keeps the search small.
 */
export function arrange(hand: Card[], wild: string): Arranged {
  const cards = hand.filter((c) => !isPrinted(c)).sort((a, b) =>
    valueOf(b, wild) - valueOf(a, wild) || SUITS.indexOf(a[1]) - SUITS.indexOf(b[1]) || rankOf(a) - rankOf(b) || (a < b ? -1 : 1));
  const printed = hand.filter(isPrinted), n = cards.length;
  const suit = cards.map((c) => SUITS.indexOf(c[1])), rank = cards.map(rankOf), val = cards.map((c) => valueOf(c, wild));
  const all = (1 << n) - 1;
  let plain = 0, total = 0;
  for (let i = 0; i < n; i++) if (cards[i][0] !== wild) { plain |= 1 << i; total += val[i]; }

  /** One bit per position in a suit, ace at both ends; 0 where there's no card. */
  const line = (mask: number, s: number): number[] => {
    const at = new Array<number>(14).fill(0);
    for (let i = n - 1; i >= 0; i--) if (mask & (1 << i) && suit[i] === s) { at[rank[i]] = 1 << i; if (rank[i] === 0) at[13] = 1 << i; }
    return at;
  };

  const memo = new Map<number, Found>();
  /** Fewest points left over from these cards with this many jokers; `seq` says a sequence is still required. */
  const search = (mask: number, jokers: number, seq: boolean): Found => {
    if (!mask) return { cost: seq ? Infinity : 0, part: null };
    const key = mask * 64 + jokers * 2 + (seq ? 1 : 0);
    const known = memo.get(key);
    if (known) return known;
    const i = 31 - Math.clz32(mask & -mask), rest = mask & ~(1 << i);
    let best: Found = { cost: val[i] + search(rest, jokers, seq).cost, part: null };
    const consider = (p: Part) => {
      if (p.need > jokers || best.cost === 0) return;
      const cost = search(mask & ~p.mask, jokers - p.need, seq && !p.seq).cost;
      if (cost < best.cost) best = { cost, part: p };
    };
    // Sequences through this card, with jokers in the gaps.
    const at = line(mask, suit[i]);
    for (const p of rank[i] === 0 ? [0, 13] : [rank[i]]) {
      let below = 0, downHoles = 0;
      for (let lo = p; lo >= 0 && downHoles <= jokers; lo--) {
        if (!at[lo]) { downHoles++; continue; }
        below |= at[lo];
        let m = below, holes = downHoles;
        for (let hi = p; hi < 14 && hi - lo < 13 && holes <= jokers; hi++) {
          if (!at[hi]) { holes++; continue; }
          m |= at[hi];
          consider({ mask: m, need: Math.max(holes, 3 - (hi - lo + 1 - holes)), seq: true, lo, hi });
        }
      }
    }
    // Sets: this rank in different suits.
    const others = [0, 1, 2, 3].filter((s) => s !== suit[i]).map((s) => {
      for (let k = 0; k < n; k++) if (mask & (1 << k) && suit[k] === s && rank[k] === rank[i]) return 1 << k;
      return 0;
    }).filter(Boolean);
    for (let sub = (1 << others.length) - 1; sub >= 0; sub--) {
      let m = 1 << i;
      others.forEach((b, k) => { if (sub & (1 << k)) m |= b; });
      consider({ mask: m, need: Math.max(0, 3 - bits(m)), seq: false, lo: 0, hi: 0 });
    }
    memo.set(key, best);
    return best;
  };

  const wilds = (mask: number) => printed.length + bits(mask & ~plain);
  // No pure sequence: everything counts.
  let best = { cost: total, first: null as Part | null, second: false };
  for (let s = 0; s < 4; s++) {
    const at = line(all, s);
    for (let lo = 0; lo < 12; lo++) {
      let m = 0, worth = 0;
      for (let hi = lo; hi < 14 && at[hi] && hi - lo < 13; hi++) {
        m |= at[hi];
        worth += val[31 - Math.clz32(at[hi])];
        if (hi - lo < 2) continue;
        const first: Part = { mask: m, need: 0, seq: true, lo, hi };
        const two = search(plain & ~m, wilds(all & ~m), true).cost;
        if (two < best.cost || (two === best.cost && !best.second)) best = { cost: two, first, second: true };
        if (total - worth < best.cost) best = { cost: total - worth, first, second: false };
      }
    }
  }

  // Write the answer out as real cards.
  const free = [...cards.filter((_, i) => !(plain & (1 << i)) && !((best.first?.mask ?? 0) & (1 << i))), ...printed].sort(bySuit);
  const melds: (Meld & { extra?: boolean })[] = [];
  const write = (p: Part, kind: Meld["kind"], counts: boolean) => {
    const out: Card[] = [];
    if (p.seq) {
      const at = line(p.mask, suit[31 - Math.clz32(p.mask)]);
      for (let q = p.lo; q <= p.hi; q++) out.push(at[q] ? cards[31 - Math.clz32(at[q])] : free.shift()!);
    } else for (let i = 0; i < n; i++) if (p.mask & (1 << i)) out.push(cards[i]);
    while (out.length < 3) out.push(free.shift()!);
    melds.push({ kind, cards: out, counts });
  };
  let left = plain, jokers = free.length, seq = best.second;
  if (best.first) { write(best.first, "pure", true); left &= ~best.first.mask; }
  const dead: Card[] = [];
  while (left) {
    const f = search(left, jokers, seq);
    if (f.part) {
      write(f.part, f.part.seq ? (f.part.need ? "seq" : "pure") : "set", best.second);
      left &= ~f.part.mask; jokers -= f.part.need; if (f.part.seq) seq = false;
    } else { const i = 31 - Math.clz32(left & -left); dead.push(cards[i]); left &= ~(1 << i); }
  }
  // Spare jokers can always go on the end of the second sequence.
  const home = best.second ? melds.slice(1).find((m) => m.kind !== "set") : undefined;
  if (home && free.length) { home.cards.push(...free.splice(0)); home.kind = "seq"; }
  dead.push(...free);
  return {
    points: Math.min(MAX_POINTS, best.cost), valid: best.second && best.cost === 0 && hand.length === HAND,
    pure: !!best.first, second: best.second, melds, dead: dead.sort(bySuit),
  };
}

/** Melds first, then loose cards by suit. */
export function tidy(hand: Card[], wild: string): Card[] {
  const a = arrange(hand, wild);
  return [...a.melds.flatMap((m) => m.cards), ...a.dead];
}

// ------------------------------------------------------------------ game

export interface LogEntry { by: number; k: "take" | "draw" | "discard" | "drop" | "left"; c?: Card } // cards drawn from the deck are never logged
export interface Deal {
  no: number; dealer: number;
  joker: Card; wild: string;          // the card turned up, and the rank it makes wild
  hands: Card[][]; stock: Card[]; open: Card[];
  turn: number; step: "draw" | "discard";
  took: Card | null; drew: Card | null;
  dropped: number[];                  // points paid for dropping, or -1 while still in
  turns: number[];                    // turns finished
  log: LogEntry[];
}
export interface Shown { melds: Meld[]; dead: Card[]; points: number; how: "won" | "lost" | "dropped" | "left" }
export interface DealResult { no: number; winner: number; declared: boolean; joker: Card; wild: string; hands: Shown[]; scores: number[]; at: number }
export interface RummyState {
  v: 1; kind: "rummy";
  players: RummySide[];
  deals: number;
  scores: number[];
  out: boolean[];                     // left the game for good
  phase: "play" | "finished";
  deal: Deal | null;
  results: DealResult[];
  winners?: number[];
}

function shuffle(deck: Card[], rng: Rng): Card[] {
  for (let i = deck.length - 1; i > 0; i--) { const j = rng(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck;
}

const nextIn = (g: RummyState, from: number, ok: (s: number) => boolean) => {
  for (let i = 1; i <= g.players.length; i++) { const s = (from + i) % g.players.length; if (ok(s)) return s; }
  return from;
};
export const playing = (g: RummyState, s: number) => !g.out[s] && g.deal!.dropped[s] < 0;

function newDeal(g: RummyState, dealer: number, rng: Rng): Deal {
  const deck = shuffle(fullDeck(), rng);
  const hands = g.players.map((_, s) => (g.out[s] ? [] : deck.splice(0, HAND)));
  const joker = deck.pop()!, open = [deck.pop()!];
  return {
    no: g.results.length + 1, dealer, joker, wild: isPrinted(joker) ? "A" : joker[0], hands, stock: deck, open,
    turn: nextIn(g, dealer, (s) => !g.out[s]), step: "draw", took: null, drew: null,
    dropped: g.players.map(() => -1), turns: g.players.map(() => 0), log: [],
  };
}

export function createRummy(players: RummySide[], deals: number, rng: Rng): RummyState {
  if (players.length < 2 || players.length > MAX_PLAYERS) fail(`Indian rummy is for 2 to ${MAX_PLAYERS} players.`);
  if (!DEAL_CHOICES.includes(deals as (typeof DEAL_CHOICES)[number])) fail("Choose 1, 3 or 6 deals.");
  const g: RummyState = {
    v: 1, kind: "rummy", players, deals, scores: players.map(() => 0), out: players.map(() => false), phase: "play", deal: null, results: [],
  };
  g.deal = newDeal(g, rng(players.length), rng);
  return g;
}

export function seatOf(g: RummyState, playerId: string): number | null {
  const s = g.players.findIndex((p) => sideId(p) === playerId);
  return s < 0 ? null : s;
}

function myDeal(g: RummyState, seat: number, step: Deal["step"]): Deal {
  if (g.phase === "finished" || !g.deal) return fail("This game has finished.");
  if (g.deal.turn !== seat) return fail("It's not your turn.");
  if (g.deal.step !== step) return fail(step === "draw" ? "You've already drawn. Choose a card to discard." : "Draw a card first.");
  return g.deal;
}

/** A joker can't be picked from the open pile, unless it's the very first card turned up. */
export const canTakeOpen = (d: Pick<Deal, "open" | "wild" | "log">): boolean => {
  const up = d.open[d.open.length - 1];
  return !!up && (!isJoker(up, d.wild) || !d.log.some((e) => e.k === "take" || e.k === "draw"));
};

export function take(g: RummyState, seat: number) {
  const d = myDeal(g, seat, "draw");
  if (!canTakeOpen(d)) fail("Jokers can't be picked from the open pile. Draw from the deck.");
  const c = d.open.pop()!;
  d.hands[seat].push(c);
  d.took = d.drew = c;
  d.step = "discard";
  d.log.push({ by: seat, k: "take", c });
}

export function draw(g: RummyState, seat: number, rng: Rng) {
  const d = myDeal(g, seat, "draw");
  if (!d.stock.length) d.stock = shuffle(d.open.splice(0, d.open.length - 1), rng); // the open pile, all but its top card, is used again
  const c = d.stock.pop() ?? fail("There are no cards left to draw.");
  d.hands[seat].push(c);
  d.took = null; d.drew = c;
  d.step = "discard";
  d.log.push({ by: seat, k: "draw" });
}

function without(d: Deal, seat: number, c: unknown): Card[] {
  if (typeof c !== "string" || !d.hands[seat].includes(c)) return fail("Choose a card from your hand.");
  if (c === d.took) return fail("You just picked that card up, so you can't put it straight back.");
  return d.hands[seat].filter((x) => x !== c);
}

export function discard(g: RummyState, seat: number, c: unknown) {
  const d = myDeal(g, seat, "discard");
  d.hands[seat] = without(d, seat, c);
  d.open.push(c as Card);
  d.log.push({ by: seat, k: "discard", c: c as Card });
  endTurn(g, seat);
}

function endTurn(g: RummyState, seat: number) {
  const d = g.deal!;
  d.took = d.drew = null;
  d.turns[seat]++;
  d.step = "draw";
  d.turn = nextIn(g, seat, (s) => playing(g, s));
}

export function declare(g: RummyState, seat: number, c: unknown, rng: Rng, now = Date.now()) {
  const d = myDeal(g, seat, "discard");
  const rest = without(d, seat, c), a = arrange(rest, d.wild);
  if (!a.valid) {
    fail(!a.pure ? "You need a pure sequence (no joker) before you can declare."
      : !a.second ? "You need a second sequence before you can declare." : `Not every card is in a group yet: ${a.points} points are left over.`);
  }
  d.hands[seat] = rest;
  endDeal(g, seat, true, rng, now);
}

export const dropCost = (d: Deal, seat: number) => (d.turns[seat] === 0 ? FIRST_DROP : LATER_DROP);

export function drop(g: RummyState, seat: number, rng: Rng, now = Date.now()) {
  const d = myDeal(g, seat, "draw");
  d.dropped[seat] = dropCost(d, seat);
  d.log.push({ by: seat, k: "drop" });
  afterExit(g, seat, rng, now);
}

/** Someone is no longer in the deal: it ends if only one player is left. */
function afterExit(g: RummyState, seat: number, rng: Rng, now: number) {
  const d = g.deal!, left = g.players.map((_, s) => s).filter((s) => playing(g, s));
  if (left.length === 1) endDeal(g, left[0], false, rng, now);
  else if (d.turn === seat) { d.took = d.drew = null; d.step = "draw"; d.turn = nextIn(g, seat, (s) => playing(g, s)); }
}

function endDeal(g: RummyState, winner: number, declared: boolean, rng: Rng, now: number) {
  const d = g.deal!;
  const hands = g.players.map((_, s): Shown => {
    if (g.out[s]) return { melds: [], dead: [], points: 0, how: "left" };
    if (d.dropped[s] >= 0) return { melds: [], dead: [], points: d.dropped[s], how: "dropped" };
    if (s === winner && !declared) return { melds: [], dead: [], points: 0, how: "won" }; // nobody left to show to
    const a = arrange(d.hands[s], d.wild);
    // Someone who never had a turn pays no more than a first drop would have cost them.
    const points = s === winner ? 0 : d.turns[s] === 0 ? Math.min(a.points, FIRST_DROP) : a.points;
    return { melds: a.melds, dead: a.dead, points, how: s === winner ? "won" : "lost" };
  });
  hands.forEach((h, s) => { g.scores[s] += h.points; });
  g.results.push({ no: d.no, winner, declared, joker: d.joker, wild: d.wild, hands, scores: [...g.scores], at: now });
  if (g.results.length >= g.deals) finish(g);
  else g.deal = newDeal(g, nextIn(g, d.dealer, (s) => !g.out[s]), rng);
}

function finish(g: RummyState) {
  const left = g.players.map((_, s) => s).filter((s) => !g.out[s]);
  const low = Math.min(...left.map((s) => g.scores[s]));
  g.phase = "finished";
  g.winners = left.filter((s) => g.scores[s] === low);
  g.deal = null;
}

/** Leaves the whole game. It carries on while at least two players, one of them a person, remain. */
export function leave(g: RummyState, seat: number, rng: Rng, now = Date.now()) {
  if (g.phase === "finished" || !g.deal) fail("This game has finished.");
  if (g.out[seat]) fail("You've already left this game.");
  const wasIn = playing(g, seat);
  g.out[seat] = true;
  const left = g.players.filter((_, s) => !g.out[s]);
  if (left.length < 2 || left.every(isCpu)) { finish(g); if (left.length === 1) g.winners = [g.out.indexOf(false)]; return; }
  g.deal!.log.push({ by: seat, k: "left" });
  if (wasIn) { g.deal!.stock.unshift(...g.deal!.hands[seat].splice(0)); shuffle(g.deal!.stock, rng); afterExit(g, seat, rng, now); }
}

/** Cards a player picked from the open pile and still holds. Everyone saw them do it. */
export function knownCards(log: LogEntry[], seat: number): Card[] {
  const held: Card[] = [];
  for (const e of log) {
    if (e.by !== seat || !e.c) continue;
    if (e.k === "take") held.push(e.c);
    else if (held.includes(e.c)) held.splice(held.indexOf(e.c), 1);
  }
  return held;
}

export const cpuToAct = (g: RummyState): boolean => !!g.deal && isCpu(g.players[g.deal.turn]);

/** Plays the computers' turns until a person is to act, or enough has been done for one request. */
export function runCpus(g: RummyState, rng: Rng, now = Date.now()) {
  for (let i = 0; i < CPU_TURNS && cpuToAct(g); i++) {
    const d = g.deal!, seat = d.turn;
    const spot = { hand: d.hands[seat], wild: d.wild, open: d.open, turns: d.turns[seat], rivals: g.players.filter((_, s) => s !== seat && playing(g, s)).length };
    if (d.step === "draw") {
      if (shouldDrop(spot)) { drop(g, seat, rng, now); continue; }
      if (canTakeOpen(d) && wantsOpen(spot)) take(g, seat); else draw(g, seat, rng);
    }
    const { card, done } = chooseDiscard({ ...spot, hand: d.hands[seat] }, d.took);
    if (done) declare(g, seat, card, rng, now); else discard(g, seat, card);
  }
}

// ------------------------------------------------------------------ words

/** What the last player to act did in their latest turn. */
export function describeLast(log: LogEntry[], names: string[]): string | null {
  const last = log[log.length - 1];
  if (!last) return null;
  const who = names[last.by];
  if (last.k === "drop") return `${who} dropped out of this deal.`;
  if (last.k === "left") return `${who} left the game.`;
  if (last.k === "draw") return `${who} drew from the deck.`;
  if (last.k === "take") return `${who} took the ${cardText(last.c!)}.`;
  const got = log[log.length - 2];
  return `${who} ${got?.k === "take" ? `took the ${cardText(got.c!)}` : "drew from the deck"} and discarded the ${cardText(last.c!)}.`;
}
export const describeDeal = (r: DealResult, names: string[]): string =>
  `${names[r.winner]} ${r.declared ? "declared and won the deal" : "won the deal: everyone else was out"}.`;
export function describeEnd(g: Pick<RummyState, "players" | "scores" | "winners" | "out">): string {
  if (!g.winners?.length) return "";
  const names = g.winners.map((w) => g.players[w].name);
  if (g.out.filter((o) => !o).length === 1) return `${names[0]} wins. Everyone else left.`;
  return `${names.join(" and ")} ${names.length > 1 ? "tie for the win" : "wins"} with ${g.scores[g.winners[0]]} points.`;
}

// ------------------------------------------------------------------ view

export interface RummyView {
  id: string; version: number; kind: "rummy";
  mySeat: number; players: RummySide[]; scores: number[]; out: boolean[]; deals: number;
  phase: RummyState["phase"]; myTurn: boolean; winners?: number[];
  deal: null | (Pick<Deal, "no" | "dealer" | "joker" | "wild" | "turn" | "step" | "took" | "open" | "dropped" | "log"> & {
    hand: Card[] | null; // yours while you're in the deal
    drew: Card | null;
    counts: number[]; stock: number; known: Card[][];
    canTake: boolean; dropCost: number;
  });
  results: DealResult[];
  spectator?: true;
}

/** What one person may see. Anyone who isn't playing sees no hands at all. */
export function rummyViewFor(g: RummyState, playerId: string, id: string, version: number): RummyView {
  const seat = seatOf(g, playerId), d = g.deal;
  return {
    id, version, kind: "rummy", mySeat: seat ?? 0, players: g.players, scores: g.scores, out: g.out, deals: g.deals,
    phase: g.phase, winners: g.winners, myTurn: !!d && d.turn === seat,
    deal: d && {
      no: d.no, dealer: d.dealer, joker: d.joker, wild: d.wild, turn: d.turn, step: d.step, took: d.took, open: d.open, dropped: d.dropped, log: d.log,
      hand: seat === null || g.out[seat] ? null : d.hands[seat], drew: d.turn === seat ? d.drew : null,
      counts: d.hands.map((h) => h.length), stock: d.stock.length, known: g.players.map((_, s) => (playing(g, s) ? knownCards(d.log, s) : [])),
      canTake: canTakeOpen(d), dropCost: dropCost(d, seat ?? 0),
    },
    results: g.results,
    ...(seat === null ? { spectator: true as const } : {}),
  };
}
