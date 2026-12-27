/**
 * The computer's Indian rummy. It sees its own cards and the open pile, nothing else. Up to three
 * computers can play in one request, so each turn has to be quick.
 */
import { arrange, isJoker, rankOf, valueOf, type Card } from "./rummy";

export interface RummySpot {
  hand: Card[]; wild: string;
  open: Card[];     // the open pile, top card last
  turns: number;    // turns this computer has finished in this deal
  rivals: number;   // others still in the deal
}

/** Steps between two cards in a suit, letting the ace sit at either end. */
const gap = (a: Card, b: Card) => {
  const d = Math.abs(rankOf(a) - rankOf(b));
  return a[0] === "A" || b[0] === "A" ? Math.min(d, 13 - d) : d;
};

// The weights here came from playing thousands of test deals against simpler players.
/** How far a hand is from finished: lower is better. `gone` counts cards that can't turn up again. */
export function cost(hand: Card[], wild: string, gone: Map<string, number>, spare = false): number {
  const a = arrange(hand, wild);
  if (a.valid || (spare && a.second && a.dead.filter((c) => !isJoker(c, wild)).length <= 1)) return -100;
  let worst = 0, n = (a.pure ? 0 : 32) + (a.second ? 0 : 15);
  const live = (rank: number, suit: string) => {
    const r = "A23456789TJQKA"[rank];
    return r === undefined || rank < 0 ? 0 : 2 - (gone.get(r + suit) ?? 0);
  };
  const loose = a.dead.filter((c) => !isJoker(c, wild));
  const all = a.pure ? loose : hand.filter((c) => c[0] !== "*");
  for (const c of loose) {
    let help = 0;
    for (const x of all) {
      if (x === c) continue;
      if (x[1] === c[1]) {
        const d = gap(x, c);
        if (d !== 1 && d !== 2) continue;
        let lo = Math.min(rankOf(x), rankOf(c)), hi = Math.max(rankOf(x), rankOf(c));
        if (hi - lo > 2) { lo = hi; hi = 13; } // next to a high ace
        help += d === 2 ? 0.6 * live(lo + 1, c[1]) : 0.6 * (live(lo - 1, c[1]) + live(hi + 1, c[1]));
      } else if (x[0] === c[0]) {
        for (const s of "shdc") if (s !== x[1] && s !== c[1]) help += 0.4 * live(rankOf(c), s);
      }
    }
    const each = 8 + valueOf(c, wild) * 0.5 - Math.min(help, 6);
    n += each;
    if (each > worst) worst = each;
  }
  return spare ? n - worst : n;
}

const countGone = (cards: Card[]) => {
  const m = new Map<string, number>();
  for (const c of cards) m.set(c.slice(0, 2), (m.get(c.slice(0, 2)) ?? 0) + 1);
  return m;
};

/** The best discard. When it's close, looks at every useful card that could come next. */
const best = (hand: Card[], wild: string, gone: Map<string, number>, banned: Card | null, look: boolean) => {
  const seen = new Set<string>();
  const options = hand.filter((c) => c !== banned && !seen.has(c.slice(0, 2)) && seen.add(c.slice(0, 2)))
    .map((card) => ({ card, low: cost(hand.filter((x) => x !== card), wild, gone) - valueOf(card, wild) * 0.05 }))
    .sort((a, b) => a.low - b.low);
  if (!look || options[0].low <= -90 || options[1].low - options[0].low > 6) return options[0];
  let pick = options[0], top = Infinity;
  for (const o of options.slice(0, 2)) {
    const rest = hand.filter((x) => x !== o.card), near = new Map<string, number>();
    const add = (rank: number, suit: string) => {
      const c = "A23456789TJQKA"[rank];
      if (c === undefined || rank < 0) return;
      const n = 2 - (gone.get(c + suit) ?? 0);
      if (n > 0 && c !== wild) near.set(c + suit, n);
    };
    const a = arrange(rest, wild);
    for (const c of a.pure ? a.dead : rest) {
      if (c[0] === "*") continue;
      const r = rankOf(c);
      for (const d of [-2, -1, 1, 2]) { add(r + d, c[1]); if (r === 0) add(13 + d, c[1]); }
      if (!a.pure) continue;
      for (const s of "shdc") if (s !== c[1]) add(r, s);
    }
    let gain = 0;
    for (const [c, n] of near) gain += n * Math.max(0, Math.min(60, o.low - cost([...rest, c + "9"], wild, gone, true)));
    const v = o.low - gain / 16;
    if (v < top) { top = v; pick = o; }
  }
  return pick;
};

export function wantsOpen(s: RummySpot): boolean {
  const up = s.open[s.open.length - 1], gone = countGone([...s.open, ...s.hand]);
  if (isJoker(up, s.wild)) return true;
  const now = cost(s.hand, s.wild, gone);
  return best([...s.hand, up], s.wild, gone, up, false).low <= now - 8;
}

export function chooseDiscard(s: RummySpot, banned: Card | null): { card: Card; done: boolean } {
  const { card, low } = best(s.hand, s.wild, countGone([...s.open, ...s.hand]), banned, true);
  return { card, done: low <= -90 };
}

/** Gives up a hopeless hand before the first draw, while it costs least. */
export function shouldDrop(s: RummySpot): boolean {
  return s.turns === 0 && cost(s.hand, s.wild, countGone(s.hand)) > (s.rivals === 1 ? 154 : 146);
}
