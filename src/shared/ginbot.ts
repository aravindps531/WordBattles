/**
 * The computer's gin rummy. It sees its own cards, the discards and what its opponent has picked up
 * from the pile: the same as a person in its seat. Each decision takes a few milliseconds at most.
 */
import { bestMelds, deadwood, fullDeck, KNOCK_MAX, rankOf, valueOf, type Card } from "./gin";

export interface GinSpot {
  hand: Card[];
  discards: Card[];
  theirs: Card[];   // cards the opponent is known to hold
  turns: number;    // turns the computer has finished in this deal
  stock: number;    // cards left in the deck
}

/** Could these two cards be part of the same meld? */
const near = (a: Card, b: Card) => a !== b && (a[0] === b[0] || (a[1] === b[1] && Math.abs(rankOf(a) - rankOf(b)) <= 2));

/** The highest total worth knocking with. Later on the opponent has tidied up, so a knock
 *  needs to be lower. These numbers, and the weights below, came from playing thousands of test games. */
export function knockLimit(turns: number): number {
  return turns < 5 ? 10 : turns < 8 ? 5 : 3;
}

export function wantsUpcard(s: GinSpot, up: Card): boolean {
  const all = [...s.hand, up];
  const { melds } = bestMelds(all);
  if (melds.some((m) => m.includes(up))) return true;
  // Not a meld, but worth it if it means knocking right now.
  return Math.min(...s.hand.map((y) => deadwood(all.filter((x) => x !== y)))) <= Math.min(KNOCK_MAX, knockLimit(s.turns));
}

/** How useful a card could be to the opponent, judging by what can't be ruled out. */
function danger(c: Card, gone: Set<Card>, theirs: Card[], unseen: Card[]): number {
  let n = 0;
  for (const t of theirs) if (near(c, t)) n += 3;
  const open = [...unseen, ...theirs].filter((x) => !gone.has(x));
  const same = open.filter((x) => x[0] === c[0]).length;
  if (same >= 2) n += same === 3 ? 1.5 : 0.5;
  const has = (d: number) => open.some((x) => x[1] === c[1] && rankOf(x) === rankOf(c) + d);
  if (has(1) && has(2)) n += 0.5;
  if (has(-1) && has(-2)) n += 0.5;
  if (has(-1) && has(1)) n += 0.5;
  return n;
}

export function chooseDiscard(s: GinSpot, banned: Card | null): { card: Card; knock: boolean } {
  const gone = new Set(s.discards), mine = new Set(s.hand), held = new Set(s.theirs);
  const unseen = fullDeck().filter((c) => !gone.has(c) && !mine.has(c) && !held.has(c));
  const options = s.hand.filter((c) => c !== banned).map((c) => {
    const rest = s.hand.filter((x) => x !== c);
    return { c, rest, left: deadwood(rest) };
  }).sort((a, b) => a.left - b.left || valueOf(b.c) - valueOf(a.c));
  const low = options[0];
  if (low.left === 0) return { card: low.c, knock: true };

  // Only discards that keep the hand close to its best are worth thinking about.
  const shortlist = options.filter((o) => o.left <= low.left + 9).slice(0, 6);
  const late = Math.min(1, s.turns / 8);
  const scored = shortlist.map((o) => {
    // Average total after the next useful card, throwing the worst leftover.
    let sum = 0;
    const worst = Math.max(...bestMelds(o.rest).dead.map(valueOf));
    for (const x of unseen) {
      let after = o.left;
      if (o.rest.some((y) => near(x, y))) {
        const m = bestMelds([...o.rest, x]);
        after = Math.min(after, m.points - Math.max(0, ...m.dead.map(valueOf)));
      } else if (o.left > 0) {
        after = Math.min(after, o.left - worst + valueOf(x)); // a low card in place of the worst leftover
      }
      sum += after;
    }
    return { ...o, cost: sum / unseen.length * 1.2 + danger(o.c, gone, s.theirs, unseen) * (0.2 + 0.4 * late) };
  }).sort((a, b) => a.cost - b.cost);

  // With the deck nearly gone, any knock beats a deal that scores nothing.
  if (low.left <= knockLimit(s.turns) || (low.left <= KNOCK_MAX && s.stock <= 4)) return { card: low.c, knock: true };
  return { card: scored[0].c, knock: false };
}
