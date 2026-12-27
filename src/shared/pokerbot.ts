/**
 * The computer poker player. It is given only a `Spot`: its own two cards and what everyone at the
 * table can see. It estimates its winning chances by dealing out random finishes against the kinds
 * of hands each opponent is likely to hold, judging by how they have bet and how loosely they play.
 */
import type { ActionKind, Card, Legal, Rng } from "./poker";

export interface SpotPlayer {
  id: string; folded: boolean; allIn: boolean; stack: number; bet: number;
  loose: number; // share of hands they choose to play, 0 to 1
}
export interface Spot {
  hole: [Card, Card]; board: Card[]; street: number; bigBlind: number;
  me: number; players: SpotPlayer[]; // in seat order
  button: number;                    // index into players
  currentBet: number; legal: Legal;
  log: { st: number; id: string; k: ActionKind; n?: number }[];
}
export interface Choice { do: "fold" | "check" | "call" | "raise"; to?: number }

// ------------------------------------------------------------------ fast scoring

const RANKS = "23456789TJQKA";
const toInt = (c: Card) => RANKS.indexOf(c[0]) * 4 + "shdc".indexOf(c[1]);
const CAT = 13 ** 5;
const cnt = new Uint8Array(13);
const suitMask = new Uint16Array(4);
const suitCnt = new Uint8Array(4);

function straight(mask: number): number {
  for (let hi = 12; hi >= 4; hi--) if (((mask >> (hi - 4)) & 31) === 31) return hi;
  return (mask & 0x100f) === 0x100f ? 3 : -1;
}
/** Packs the highest `n` ranks of a mask into base 13. */
function top(mask: number, n: number): number {
  let v = 0;
  for (let r = 12; r >= 0 && n > 0; r--) if (mask & (1 << r)) { v = v * 13 + r; n--; }
  while (n-- > 0) v *= 13;
  return v;
}

/** Bigger is better; same ordering as `evaluate`, but quick enough to run thousands of times. */
export function score(cards: number[]): number {
  cnt.fill(0); suitMask.fill(0); suitCnt.fill(0);
  let mask = 0;
  for (const c of cards) { const r = c >> 2, s = c & 3; cnt[r]++; suitCnt[s]++; suitMask[s] |= 1 << r; mask |= 1 << r; }
  let flush = -1;
  for (let s = 0; s < 4; s++) if (suitCnt[s] >= 5) flush = suitMask[s];
  if (flush >= 0) { const h = straight(flush); if (h >= 0) return 8 * CAT + h; }
  let quad = -1, trip = -1, p1 = -1, p2 = -1;
  for (let r = 12; r >= 0; r--) {
    if (cnt[r] === 4) { if (quad < 0) quad = r; }
    else if (cnt[r] === 3 && trip < 0) trip = r;
    else if (cnt[r] >= 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
  }
  if (quad >= 0) return 7 * CAT + quad * 13 + top(mask & ~(1 << quad), 1);
  if (trip >= 0 && p1 >= 0) return 6 * CAT + trip * 13 + p1;
  if (flush >= 0) return 5 * CAT + top(flush, 5);
  const st = straight(mask);
  if (st >= 0) return 4 * CAT + st;
  if (trip >= 0) return 3 * CAT + trip * 169 + top(mask & ~(1 << trip), 2);
  if (p2 >= 0) return 2 * CAT + (p1 * 13 + p2) * 13 + top(mask & ~(1 << p1) & ~(1 << p2), 1);
  if (p1 >= 0) return CAT + p1 * 2197 + top(mask & ~(1 << p1), 3);
  return top(mask, 5);
}

// ------------------------------------------------------------------ starting hands

/** All 169 starting hands, best first, ranked by how often they win against two random hands. */
const ORDER = ("AA KK QQ JJ TT 99 AKs 88 AQs AKo AQo AJs KQs ATs 77 KJs AJo KQo KTs A9s ATo QJs A8s KJo QTs 66 QJo A7s K9s KTo JTs A9o A8o A6s Q9s K8s A5s QTo A4s 55 J9s A7o A2s Q8s K7s A5o K9o T9s A3s JTo K6s A4o J8s A6o 44 Q9o Q7s K8o K5s T8s A3o K4s K7o J9o T9o Q6s 98s K3s Q8o J7s T7s K6o J8o A2o Q5s Q4s K5o K2s 97s 33 J5s Q3s 87s K4o J6s T8o 98o T6s Q2s Q7o Q6o 76s J4s K3o 96s J7o Q5o 86s T7o J3s T5s 22 97o K2o 87o 65s Q4o 85s 75s 95s J6o T3s J5o 54s 76o Q3o J2s 84s T4s 86o Q2o 74s T6o 64s 96o T2s 94s J4o 93s J3o 53s 92s T5o J2o 85o 43s 75o 83s 65o 63s 95o T4o 82s 73s 52s T3o 54o 64o 84o 74o 32s 42s 94o T2o 72s 62s 93o 53o 63o 92o 73o 43o 83o 82o 42o 52o 62o 32o 72o").split(" ");
/** Share of all deals that are at least as good as this hand: 0.005 for aces, 1 for the worst. */
const PCT = new Map<string, number>();
{
  let n = 0;
  for (const h of ORDER) { n += h.length === 2 ? 6 : h[2] === "s" ? 4 : 12; PCT.set(h, n / 1326); }
}
const PCT_BY_CARDS = new Float32Array(52 * 52);
for (let a = 0; a < 52; a++) for (let b = 0; b < 52; b++) {
  if (a === b) continue;
  const hi = Math.max(a >> 2, b >> 2), lo = Math.min(a >> 2, b >> 2);
  PCT_BY_CARDS[a * 52 + b] = PCT.get(RANKS[hi] + RANKS[lo] + (hi === lo ? "" : (a & 3) === (b & 3) ? "s" : "o"))!;
}

// ------------------------------------------------------------------ reading opponents

/** How well two cards connect with the board: 0 nothing, 1 weak pair, 2 top pair or better pair, 3 strong. `draw`: a good draw. */
function connect(a: number, b: number, board: number[], boardCat: number): { tier: number; draw: boolean } {
  const cat = Math.floor(score([a, b, ...board]) / CAT);
  const ra = a >> 2, rb = b >> 2;
  let topRank = 0, mask = (1 << ra) | (1 << rb);
  const suits = [0, 0, 0, 0];
  for (const c of board) { topRank = Math.max(topRank, c >> 2); mask |= 1 << (c >> 2); suits[c & 3]++; }
  let draw = false;
  if (board.length < 5) {
    suits[a & 3]++; suits[b & 3]++;
    draw = suits[a & 3] === 4 || suits[b & 3] === 4;
    if (!draw && cat < 4) {
      let outs = 0;
      for (let r = 0; r < 13; r++) if (!(mask & (1 << r)) && straight(mask | (1 << r)) >= 0) outs++;
      draw = outs >= 2;
    }
  }
  let tier = 0;
  if (cat >= 3 && cat > boardCat) tier = 3;
  else if (cat === 2 && boardCat === 0) tier = 3;
  else if (cat > boardCat) {
    const pair = ra === rb ? ra : board.some((c) => c >> 2 === ra) && board.some((c) => c >> 2 === rb) ? Math.max(ra, rb)
      : board.some((c) => c >> 2 === ra) ? ra : rb;
    tier = pair >= topRank ? 2 : 1;
  }
  return { tier, draw };
}

interface Read { width: number; bets: number; calls: number }

/** What an opponent's betting this hand says about their cards, stretched for people who play lots of hands. */
function readOf(s: Spot, p: SpotPlayer): Read {
  let raises = 0, mine = 0, called = false, bets = 0, calls = 0;
  for (const e of s.log) {
    if (e.st === 0) {
      if (e.k === "raise") { raises++; if (e.id === p.id) mine = raises; }
      if (e.k === "call" && e.id === p.id) called = true;
    } else if (e.id === p.id) {
      if (e.k === "bet") bets++;
      if (e.k === "raise") bets += 1.6;
      if (e.k === "call") calls++;
    }
  }
  const base = mine >= 3 ? 0.04 : mine === 2 ? 0.09 : mine === 1 ? 0.24 : called ? (raises ? 0.36 : 0.6) : 1;
  const stretch = 0.45 + p.loose * 1.6; // 1 for someone who plays about a third of their hands
  return { width: Math.min(1, base * Math.max(0.6, stretch)), bets, calls };
}

const BET_WEIGHT = [0.22, 0.4, 1, 1.25];
const CALL_WEIGHT = [0.2, 0.9, 1, 0.8];

/** Chance of winning at showdown (a split counts as a share) against those reads. */
export function equity(hole: number[], board: number[], reads: Read[], rng: Rng, runs: number): number {
  const deck: number[] = [];
  for (let c = 0; c < 52; c++) if (!hole.includes(c) && !board.includes(c)) deck.push(c);
  const boardCat = board.length ? Math.floor(score(board) / CAT) : 0;
  const need = 5 - board.length;
  // One draw from the real random source seeds a quick generator for the simulation.
  let seed = rng(0x7fffffff) | 1;
  const rand = (n: number) => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  let won = 0, total = 0;
  for (let i = 0; i < runs; i++) {
    let used = 0, weight = 1;
    const take = () => { const j = used + rand(deck.length - used); const c = deck[j]; deck[j] = deck[used]; deck[used++] = c; return c; };
    const theirs: number[][] = [];
    for (const r of reads) {
      let a = 0, b = 0;
      for (let t = 0; t < 24; t++) {
        a = take(); b = take();
        if (PCT_BY_CARDS[a * 52 + b] <= r.width || t === 23) break;
        used -= 2;
      }
      if (board.length && (r.bets || r.calls)) {
        const { tier, draw } = connect(a, b, board, boardCat);
        if (r.bets) weight *= Math.max(BET_WEIGHT[tier], draw ? 0.7 : 0) ** r.bets;
        if (r.calls) weight *= Math.max(CALL_WEIGHT[tier], draw ? 0.9 : 0) ** r.calls;
      }
      theirs.push([a, b]);
    }
    const full = [...board];
    for (let n = 0; n < need; n++) full.push(take());
    const me = score([...hole, ...full]);
    let ties = 1, lost = false;
    for (const h of theirs) {
      const v = score([...h, ...full]);
      if (v > me) { lost = true; break; }
      if (v === me) ties++;
    }
    total += weight;
    if (!lost) won += weight / ties;
  }
  return total ? won / total : 0;
}

// ------------------------------------------------------------------ deciding

const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

export function decide(s: Spot, rng: Rng, runs = 1500): Choice {
  const l = s.legal, me = s.players[s.me];
  const chance = (p: number) => rng(1000) < p * 1000;
  const passive = (): Choice => ({ do: l.call ? "call" : "check" });
  const giveUp = (): Choice => ({ do: l.call ? "fold" : "check" });
  const raiseTo = (n: number): Choice => {
    if (!l.canRaise) return passive();
    let to = Math.max(l.minTo, Math.min(l.maxTo, round5(n)));
    if (to > l.maxTo * 0.7) to = l.maxTo; // don't leave a few useless chips behind
    return { do: "raise", to };
  };
  const rivals = s.players.filter((p) => p !== me && !p.folded);
  // The most anyone could still win from us.
  const depth = Math.min(me.stack + me.bet, Math.max(...rivals.map((p) => p.stack + p.bet)));
  return s.street === 0 ? preflop() : postflop();

  function preflop(): Choice {
    const pct = PCT_BY_CARDS[toInt(s.hole[0]) * 52 + toInt(s.hole[1])];
    const pair = s.hole[0][0] === s.hole[1][0], suited = s.hole[0][1] === s.hole[1][1];
    const n = s.players.length, bb = s.bigBlind;
    const raises = s.log.filter((e) => e.k === "raise").length;
    const limpers = s.log.filter((e) => e.k === "call").length;
    // Players still to act behind us before the flop: fewer means we can play more hands.
    const place = (s.me - s.button + n) % n; // 0 dealer, 1 small blind, 2 big blind
    const behind = n === 2 ? (s.me === s.button ? 1 : 0) : place === 0 ? 2 : place <= 2 ? 2 - place : n - place + 2;
    if (raises === 0) {
      const open = n === 2 ? 0.8 : [0.3, 0.42, 0.46, 0.32, 0.25, 0.2, 0.16, 0.14][Math.min(7, behind)];
      if (limpers === 0) return pct <= open ? raiseTo((n === 2 ? 2.5 : 3) * bb) : giveUp();
      if (pct <= open * (n === 2 ? 0.55 : 0.5)) return raiseTo((4 + limpers) * bb);
      return l.call === 0 || pct <= open * 1.1 || (pair && l.call <= bb) || (suited && pct < 0.6 && behind <= 2) ? passive() : giveUp();
    }
    const raiser = [...s.log].reverse().find((e) => e.k === "raise")!;
    const who = s.players.find((p) => p.id === raiser.id) ?? rivals[0];
    const loose = Math.max(0.6, Math.min(2, 0.45 + who.loose * 1.6));
    const size = s.currentBet / bb;
    const risk = l.call / Math.max(1, me.stack); // share of our chips it costs to go on
    const inPlace = s.me === s.button || n === 2;
    if (raises === 1 && size <= 12) {
      const value = (n === 2 ? 0.11 : 0.05) * loose;
      if (pct <= value) return raiseTo(s.currentBet * (inPlace ? 3 : 3.6) + limpers * bb);
      const callers = s.log.filter((e, i) => e.k === "call" && i > s.log.indexOf(raiser)).length;
      let wide = (n === 2 ? 0.55 : place === 2 ? 0.3 : inPlace ? 0.24 : 0.15) * loose ** 0.7 * (3 / Math.max(2, size)) ** 0.6 + callers * 0.04;
      if (suited) wide *= 1.2;
      if (suited && pct > wide && pct < wide * 1.5 && callers === 0 && chance(0.16)) return raiseTo(s.currentBet * 3.2); // a bluff now and then
      if (pct <= wide) return passive();
      return pair && depth > l.call * 14 ? passive() : giveUp(); // hoping for three of a kind, when it pays enough
    }
    // Big raises and re-raises: only strong hands go on, a little wider against people who raise a lot.
    const strong = (raises >= 3 ? 0.013 : 0.024) * loose;
    if (pct <= strong) return raiseTo(s.currentBet * 2.4);
    if (risk > 0.3) {
      // For a big share of our chips, work out the odds properly.
      const e = equity(s.hole.map(toInt), [], rivals.filter((p) => p.bet >= s.currentBet || p.allIn).slice(0, 3).map((p) => readOf(s, p)), rng, runs);
      return e > l.call / (l.pot + l.call) + 0.04 ? passive() : giveUp();
    }
    return pct <= (raises >= 3 ? 0.03 : n === 2 ? 0.17 : 0.08) * loose || (pair && depth > l.call * 14) ? passive() : giveUp();
  }

  function postflop(): Choice {
    const hole = s.hole.map(toInt), board = s.board.map(toInt);
    const reads = rivals.map((p) => readOf(s, p));
    const e = equity(hole, board, reads.sort((a, b) => a.width - b.width).slice(0, 4), rng, runs);
    const { tier, draw } = connect(hole[0], hole[1], board, Math.floor(score(board) / CAT));
    const n = rivals.length;
    const river = s.street === 3;
    const avgLoose = rivals.reduce((x, p) => x + p.loose, 0) / n;
    const raisesNow = s.log.filter((x) => x.st === s.street && (x.k === "raise" || x.k === "bet")).length;
    const lastPre = [...s.log].reverse().find((x) => x.st === 0 && x.k === "raise");
    const led = lastPre?.id === me.id;
    const checkedToUs = !s.players.some((p) => p !== me && !p.folded && s.log.some((x) => x.st === s.street && x.id === p.id && x.k !== "check"));
    // People who call a lot should be bluffed less and value-bet more.
    const bluffable = Math.max(0, 1.25 - avgLoose * 1.3) * (n === 1 ? 1 : n === 2 ? 0.4 : 0.08);
    const betSize = (f: number) => raiseTo(me.bet + l.pot * f);

    if (l.call === 0) {
      const fair = n === 1 ? 0.6 : n === 2 ? 0.5 : 0.42;
      const value = fair - (avgLoose > 0.5 ? 0.03 : 0) + (river ? 0.04 : 0);
      if (e >= value + 0.18) return chance(river ? 1 : 0.9) ? betSize(avgLoose > 0.5 ? 0.85 : 0.7) : passive();
      if (e >= value) return chance(0.82) ? betSize(0.55) : passive();
      if (!l.canRaise) return passive();
      if (draw && chance(0.5 * Math.min(1, bluffable + 0.2))) return betSize(0.6);
      if (s.street === 1 && led && checkedToUs && chance(0.6 * bluffable)) return betSize(0.45);
      if (!river && s.street === 2 && led && e < 0.4 && chance(0.25 * bluffable)) return betSize(0.65);
      if (river && e < 0.25 && tier === 0 && chance(0.28 * bluffable)) return betSize(0.7);
      return passive();
    }

    const price = l.call / (l.pot + l.call);
    const behindMargin = river ? 0.02 : 0.03;
    const deepEnough = depth > l.call * 6;
    if (l.canRaise) {
      const bar = (n === 1 ? 0.76 : 0.7) + raisesNow * 0.05;
      if (e >= bar && (tier >= 2 || river || e > 0.88)) return raiseTo(s.currentBet * 2 + l.pot * 0.45);
      if (draw && !river && raisesNow === 1 && deepEnough && chance(0.16 * bluffable)) return raiseTo(s.currentBet * 2 + l.pot * 0.4);
    }
    const margin = draw && !river && deepEnough ? -0.05 : behindMargin;
    return e >= price + margin ? passive() : giveUp();
  }
}
