import {
  bagFor, BLANK, rulesFor, SCORELESS_TURN_LIMIT, TILE_POINTS, WILD_DECK, WILD_HAND_LIMIT, WILD_INFO, THIEF_LIMIT, changeTile, isChanged, originalTile, tileLetter,
  type Rules, type Variant, type WildCard,
} from "./constants";

/** A tile on the board. `b` marks a blank standing in for letter `l`. */
/** b: worth 0. o: what an Alchemist's tile was before (never sent to players). */
export interface Cell { l: string; b?: true; o?: string }
export type Board = (Cell | null)[][];

/** A tile the current player is placing this turn. */
export interface PlacedTile {
  r: number; c: number; l: string; b?: boolean;
  t?: string; // only for a tile changed by the Alchemist: the rack tile being played
}

export interface WordScore { w: string; s: number }

export type MoveKind = "play" | "exchange" | "pass" | "resign" | "card";

export interface Move {
  seat: number;
  kind: MoveKind;
  score: number;
  at: number;
  words?: WordScore[];
  tiles?: PlacedTile[];
  bingo?: boolean;
  count?: number; // tiles exchanged, or tiles wiped out or swapped by a card
  found?: number; // mystery cards picked up by this play
  lost?: number;  // mystery cards thrown away because the hand was full
  // kind = "card"
  card?: WildCard;
  hit?: { r: number; c: number; l?: string }[]; // squares the card cleared (with the letter) or changed
  from?: string; to?: string;       // Alchemist, when it used to change a letter on the board
  victim?: number;                  // Thief with an empty bag: the seat swapped with
}

/** Mega Wild only: hidden cards on the board and in players' hands. */
export interface WildState {
  mystery: { r: number; c: number; card: WildCard }[]; // squares not yet covered
  hands: WildCard[][];                                 // by seat
  used: boolean;                                       // a card was played this turn
  encore: boolean;                                     // the next word keeps the turn
}

/** How a card is played. */
export interface CardPlay {
  card: WildCard;
  r?: number; c?: number;        // Bomb centre, Earthquake square
  axis?: "row" | "col";          // Earthquake, only from pages opened before it cleared both
  letter?: string;               // Alchemist: new letter
  tiles?: string[];              // Thief: the tiles to give away
  tile?: string;                 // Alchemist: the rack tile to change. Thief: `tiles`, as older pages send it
  victim?: number;               // Thief with an empty bag: whom to swap with
}

export interface EndSummary {
  reason: "out" | "scoreless" | "resigned";
  /** Points added/subtracted per seat for tiles left on racks. */
  adjustments: number[];
  winners: number[]; // seat indexes
}

export interface GameState {
  v: 1;
  variant?: Variant;        // absent = standard (games created before Mega existed)
  /** Live tries: everyone sees tiles being arranged before they're played. Absent = on. */
  liveTries?: boolean;
  liveTriesOffBy?: string;  // player id who switched it off
  seats: string[];          // player ids, in turn order
  names: string[];          // display names, by seat
  board: Board;
  bag: string[];
  racks: string[][];        // by seat
  scores: number[];         // by seat
  resigned: boolean[];      // by seat
  turn: number;             // seat index whose turn it is
  scorelessStreak: number;
  status: "active" | "finished";
  end?: EndSummary;
  moves: Move[];
  wild?: WildState;
}

export type Rng = (n: number) => number; // returns integer in [0, n)

export class MoveError extends Error {}

// ---------------------------------------------------------------- board utils

export function emptyBoard(size = 15): Board {
  return Array.from({ length: size }, () => Array<Cell | null>(size).fill(null));
}

export function isBoardEmpty(board: Board): boolean {
  return board.every((row) => row.every((c) => c === null));
}

export function rulesOf(g: { variant?: Variant }): Rules {
  return rulesFor(g.variant);
}

export function shuffle<T>(arr: T[], rng: Rng): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function rackValue(rack: string[]): number {
  return rack.reduce((sum, t) => sum + (isChanged(t) ? 0 : TILE_POINTS[t]), 0);
}

// ------------------------------------------------------- placement & scoring

export interface FormedWord {
  word: string;
  score: number;
  cells: { r: number; c: number }[];
}

export interface PlacementResult {
  words: FormedWord[];
  score: number;
  bingo: boolean;
}

/**
 * Validates the geometry of a placement and computes the words it forms and
 * their scores. Does NOT check words against the dictionary.
 * Throws MoveError with a player-friendly message when the placement is illegal.
 */
export function evaluatePlacement(board: Board, tiles: PlacedTile[], rules: Rules = rulesFor("standard")): PlacementResult {
  const size = board.length;
  const inBounds = (r: number, c: number) => r >= 0 && r < size && c >= 0 && c < size;
  if (tiles.length === 0) throw new MoveError("Place at least one tile.");
  if (tiles.length > rules.rackSize) throw new MoveError("Too many tiles.");

  const placed = new Map<string, PlacedTile>();
  for (const t of tiles) {
    if (!Number.isInteger(t.r) || !Number.isInteger(t.c) || !inBounds(t.r, t.c)) {
      throw new MoveError("Tile is off the board.");
    }
    if (!/^[A-Z]$/.test(t.l)) throw new MoveError("Choose a letter for the blank tile.");
    if (board[t.r][t.c]) throw new MoveError("That square is already taken.");
    const key = `${t.r},${t.c}`;
    if (placed.has(key)) throw new MoveError("Two tiles on the same square.");
    placed.set(key, t);
  }

  const sameRow = tiles.every((t) => t.r === tiles[0].r);
  const sameCol = tiles.every((t) => t.c === tiles[0].c);
  if (!sameRow && !sameCol) {
    throw new MoveError("Tiles must be in a single row or column.");
  }

  const at = (r: number, c: number): Cell | PlacedTile | null => {
    if (!inBounds(r, c)) return null;
    return board[r][c] ?? placed.get(`${r},${c}`) ?? null;
  };

  // Contiguity: no gaps between the first and last new tile.
  if (tiles.length > 1) {
    if (sameRow) {
      const r = tiles[0].r;
      const cs = tiles.map((t) => t.c);
      for (let c = Math.min(...cs); c <= Math.max(...cs); c++) {
        if (!at(r, c)) throw new MoveError("Tiles must form one connected line with no gaps.");
      }
    } else {
      const c = tiles[0].c;
      const rs = tiles.map((t) => t.r);
      for (let r = Math.min(...rs); r <= Math.max(...rs); r++) {
        if (!at(r, c)) throw new MoveError("Tiles must form one connected line with no gaps.");
      }
    }
  }

  const first = isBoardEmpty(board);
  if (first) {
    if (!placed.has(`${rules.center},${rules.center}`)) {
      throw new MoveError("The first word must cover the centre star.");
    }
  } else {
    const touches = tiles.some(({ r, c }) =>
      [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].some(
        ([rr, cc]) => inBounds(rr, cc) && board[rr][cc] !== null,
      ),
    );
    if (!touches) throw new MoveError("New tiles must connect to tiles already on the board.");
  }

  const wordAt = (r0: number, c0: number, dr: number, dc: number): FormedWord | null => {
    let r = r0, c = c0;
    while (at(r - dr, c - dc)) { r -= dr; c -= dc; }
    const cells: { r: number; c: number }[] = [];
    let letters = "";
    let sum = 0;
    let mult = 1;
    while (at(r, c)) {
      const cell = at(r, c)!;
      const isNew = placed.has(`${r},${c}`);
      let pts = cell.b ? 0 : TILE_POINTS[cell.l];
      if (isNew) {
        const p = rules.premiums[r][c];
        if (p === "DL") pts *= 2;
        else if (p === "TL") pts *= 3;
        else if (p === "QL") pts *= 4;
        else if (p === "DW") mult *= 2;
        else if (p === "TW") mult *= 3;
        else if (p === "QW") mult *= 4;
      }
      sum += pts;
      letters += cell.l;
      cells.push({ r, c });
      r += dr; c += dc;
    }
    if (cells.length < 2) return null;
    return { word: letters, score: sum * mult, cells };
  };

  // Main direction: along the line of tiles. For a single tile, whichever
  // direction(s) form a word.
  const words: FormedWord[] = [];
  const t0 = tiles[0];
  let horizontal: boolean;
  if (tiles.length > 1) horizontal = sameRow;
  else horizontal = !!(at(t0.r, t0.c - 1) || at(t0.r, t0.c + 1));

  const main = horizontal ? wordAt(t0.r, t0.c, 0, 1) : wordAt(t0.r, t0.c, 1, 0);
  if (main) words.push(main);
  for (const t of tiles) {
    const cross = horizontal ? wordAt(t.r, t.c, 1, 0) : wordAt(t.r, t.c, 0, 1);
    if (cross) words.push(cross);
  }
  if (words.length === 0) throw new MoveError("A word must be at least two letters long.");

  const bingo = tiles.length === rules.rackSize;
  const score = words.reduce((s, w) => s + w.score, 0) + (bingo ? rules.bingoBonus : 0);
  return { words, score, bingo };
}

// ------------------------------------------------------------- game lifecycle

export function createGame(players: { id: string; name: string }[], rng: Rng, variant: Variant = "standard"): GameState {
  const rules = rulesFor(variant);
  if (players.length < 2 || players.length > 4) {
    throw new MoveError("A game needs 2 to 4 players.");
  }
  if (new Set(players.map((p) => p.id)).size !== players.length) {
    throw new MoveError("Each player can only be in a game once.");
  }
  const order = shuffle([...players], rng); // random starting order
  const bag = shuffle(bagFor(rules), rng);
  const racks = order.map(() => bag.splice(0, rules.rackSize));
  return {
    v: 1,
    ...(variant === "standard" ? {} : { variant }),
    seats: order.map((p) => p.id),
    names: order.map((p) => p.name),
    board: emptyBoard(rules.size),
    bag,
    racks,
    scores: order.map(() => 0),
    resigned: order.map(() => false),
    turn: 0,
    scorelessStreak: 0,
    status: "active",
    moves: [],
    ...(variant === "wild" ? { wild: { mystery: dealMystery(rules, rng), hands: order.map(() => []), used: false, encore: false } } : {}),
  };
}

/** Spreads the deck over plain squares: away from the centre and edges, and from each other. */
function dealMystery(rules: Rules, rng: Rng): WildState["mystery"] {
  const spots: { r: number; c: number }[] = [];
  for (let r = 2; r < rules.size - 2; r++) {
    for (let c = 2; c < rules.size - 2; c++) {
      if (!rules.premiums[r][c] && Math.max(Math.abs(r - rules.center), Math.abs(c - rules.center)) > 2) spots.push({ r, c });
    }
  }
  shuffle(spots, rng);
  const picked: { r: number; c: number }[] = [];
  for (const gap of [3, 2, 1]) { // relax the spacing only if we run out of room
    for (const s of spots) {
      if (picked.length === WILD_DECK.length) break;
      if (picked.every((p) => Math.max(Math.abs(p.r - s.r), Math.abs(p.c - s.c)) >= gap)) picked.push(s);
    }
  }
  const deck = shuffle([...WILD_DECK], rng);
  return picked.map((p, i) => ({ ...p, card: deck[i] }));
}

export function activeSeats(g: GameState): number[] {
  return g.seats.map((_, i) => i).filter((i) => !g.resigned[i]);
}

export function nextSeat(g: GameState, from: number): number {
  const n = g.seats.length;
  for (let k = 1; k <= n; k++) {
    const s = (from + k) % n;
    if (!g.resigned[s]) return s;
  }
  return from;
}

function assertTurn(g: GameState, seat: number) {
  if (g.status !== "active") throw new MoveError("This game has finished.");
  if (seat !== g.turn) throw new MoveError("It is not your turn.");
}

/** Removes tiles from a rack; blanks are '?'. Returns the new rack or throws. */
function takeFromRack(rack: string[], needed: string[]): string[] {
  const left = [...rack];
  for (const t of needed) {
    const i = left.indexOf(t);
    if (i < 0) throw new MoveError("You don't have those tiles.");
    left.splice(i, 1);
  }
  return left;
}

/** Which rack tile is being placed. A changed tile can only be played as the letter it became. */
export function rackTile(t: PlacedTile): string {
  const l = String(t.l ?? "").toUpperCase();
  if (typeof t.t === "string" && isChanged(t.t)) {
    if (tileLetter(t.t) !== l) throw new MoveError("You don't have those tiles.");
    return t.t;
  }
  return t.b ? BLANK : l;
}

function advance(g: GameState) {
  g.turn = nextSeat(g, g.turn);
  if (g.wild) { g.wild.used = false; g.wild.encore = false; }
}

/** After a word: normally the next player's turn, unless an Encore card keeps it (no second card, so no chains). */
function advanceAfterPlay(g: GameState) {
  if (g.wild?.encore) g.wild.encore = false;
  else advance(g);
}

function finish(g: GameState, reason: EndSummary["reason"], outSeat?: number) {
  const adjustments = g.seats.map(() => 0);
  if (reason === "out" && outSeat !== undefined) {
    let bonus = 0;
    for (const s of activeSeats(g)) {
      if (s === outSeat) continue;
      const v = rackValue(g.racks[s]);
      adjustments[s] -= v;
      bonus += v;
    }
    adjustments[outSeat] += bonus;
  } else if (reason === "scoreless") {
    for (const s of activeSeats(g)) adjustments[s] -= rackValue(g.racks[s]);
  }
  g.scores = g.scores.map((s, i) => s + adjustments[i]);
  const contenders = activeSeats(g);
  const best = Math.max(...contenders.map((s) => g.scores[s]));
  g.end = {
    reason,
    adjustments,
    winners: contenders.filter((s) => g.scores[s] === best),
  };
  g.status = "finished";
}

function afterScoreless(g: GameState, next = advance) {
  g.scorelessStreak += 1;
  if (g.scorelessStreak >= SCORELESS_TURN_LIMIT) finish(g, "scoreless");
  else next(g);
}

export interface PlayOptions {
  isWord: (w: string) => boolean;
  now?: number;
}

/** Applies a play. Throws MoveError on illegal moves or invalid words. */
export function applyPlay(g: GameState, seat: number, tiles: PlacedTile[], opts: PlayOptions): Move {
  assertTurn(g, seat);
  const played = tiles.map(rackTile);
  const norm = tiles.map((t, i) => ({
    r: t.r, c: t.c, l: String(t.l ?? "").toUpperCase(), ...(t.b || isChanged(played[i]) ? { b: true } : {}),
  }));
  const rackAfter = takeFromRack(g.racks[seat], played);
  const rules = rulesOf(g);
  const result = evaluatePlacement(g.board, norm, rules);
  const bad = result.words.filter((w) => !opts.isWord(w.word)).map((w) => w.word);
  if (bad.length) {
    throw new MoveError(
      `${bad.length > 1 ? "Not valid words" : "Not a valid word"}: ${[...new Set(bad)].join(", ")}`,
    );
  }

  norm.forEach((t, i) => {
    g.board[t.r][t.c] = t.b ? { l: t.l, b: true, ...(isChanged(played[i]) ? { o: originalTile(played[i]) } : {}) } : { l: t.l };
  });
  const drawn = g.bag.splice(0, rules.rackSize - rackAfter.length);
  g.racks[seat] = [...rackAfter, ...drawn];
  g.scores[seat] += result.score;

  const move: Move = {
    seat, kind: "play", score: result.score, at: opts.now ?? Date.now(),
    words: result.words.map((w) => ({ w: w.word, s: w.score })),
    tiles: norm, ...(result.bingo ? { bingo: true } : {}),
  };
  if (g.wild) {
    const covered = g.wild.mystery.filter((m) => norm.some((t) => t.r === m.r && t.c === m.c));
    if (covered.length) {
      g.wild.mystery = g.wild.mystery.filter((m) => !covered.includes(m));
      const room = Math.max(0, WILD_HAND_LIMIT - g.wild.hands[seat].length);
      const kept = covered.slice(0, room);
      g.wild.hands[seat].push(...kept.map((m) => m.card));
      if (kept.length) move.found = kept.length;
      if (covered.length > kept.length) move.lost = covered.length - kept.length;
    }
  }
  g.moves.push(move);

  if (g.racks[seat].length === 0 && g.bag.length === 0) {
    finish(g, "out", seat);
  } else if (result.score === 0) {
    afterScoreless(g, advanceAfterPlay);
  } else {
    g.scorelessStreak = 0;
    advanceAfterPlay(g);
  }
  return move;
}

// ------------------------------------------------------------- Mega Wild cards

/** The squares a Bomb or Earthquake would hit. */
export function cardArea(size: number, card: WildCard, r: number, c: number): { r: number; c: number }[] {
  const out: { r: number; c: number }[] = [];
  if (card === "bomb") {
    for (let a = r - 1; a <= r + 1; a++) for (let b = c - 1; b <= c + 1; b++) {
      if (a >= 0 && b >= 0 && a < size && b < size) out.push({ r: a, c: b });
    }
  } else if (card === "quake") {
    for (let i = 0; i < size; i++) out.push({ r, c: i });
    for (let i = 0; i < size; i++) if (i !== r) out.push({ r: i, c });
  }
  return out;
}

/**
 * Plays a wildcard. It doesn't use up the turn: the player still plays, swaps or passes afterwards.
 * One card per turn. Points already scored are never taken away.
 */
export function applyCard(g: GameState, seat: number, p: CardPlay, opts: PlayOptions & { rng: Rng }): Move {
  assertTurn(g, seat);
  const w = g.wild;
  if (!w) throw new MoveError("This game has no wildcards.");
  if (w.used) throw new MoveError("You can only use one card per turn.");
  const held = w.hands[seat].indexOf(p.card);
  if (held < 0) throw new MoveError("You don't have that card.");
  const move: Move = { seat, kind: "card", card: p.card, score: 0, at: opts.now ?? Date.now() };
  const size = g.board.length;
  const square = () => {
    const { r, c } = p;
    if (!Number.isInteger(r) || !Number.isInteger(c) || r! < 0 || c! < 0 || r! >= size || c! >= size) {
      throw new MoveError("Choose a square on the board.");
    }
    return { r: r!, c: c! };
  };

  switch (p.card) {
    case "bomb":
    case "quake": {
      // An older page would have shown the player only one line lighting up.
      if (p.card === "quake" && p.axis) throw new MoveError("Earthquake now clears the row and the column. Close the app and open it again to use it.");
      const { r, c } = square();
      const hit: NonNullable<Move["hit"]> = cardArea(size, p.card, r, c).filter((s) => g.board[s.r][s.c]);
      if (!hit.length) throw new MoveError("There are no tiles there to clear.");
      for (const s of hit) {
        const cell = g.board[s.r][s.c]!;
        g.bag.push(cell.o ?? (cell.b ? BLANK : cell.l));
        s.l = cell.l;
        g.board[s.r][s.c] = null;
      }
      shuffle(g.bag, opts.rng);
      move.hit = hit;
      move.count = hit.length;
      break;
    }
    case "alchemist": {
      if (p.r !== undefined) throw new MoveError("Alchemist now changes one of your own tiles. Close the app and open it again to use it.");
      const tile = String(p.tile ?? ""), letter = String(p.letter ?? "").toUpperCase();
      const i = g.racks[seat].indexOf(tile);
      if (i < 0) throw new MoveError("Choose one of your tiles.");
      if (tile === BLANK) throw new MoveError("A blank can already be any letter. Choose another tile.");
      if (!/^[A-Z]$/.test(letter)) throw new MoveError("Choose a new letter.");
      if (letter === tileLetter(tile)) throw new MoveError("Choose a different letter.");
      g.racks[seat][i] = changeTile(tile, letter); // the move doesn't say which: racks are private
      break;
    }
    case "thief": {
      // `tile` is what pages opened before the three-tile Thief still send.
      const asked: unknown = p.tiles ?? (p.tile === undefined ? [] : [p.tile]);
      if (!Array.isArray(asked) || !asked.length) throw new MoveError("Choose which tiles to give away.");
      if (asked.length > THIEF_LIMIT) throw new MoveError(`You can swap up to ${THIEF_LIMIT} tiles.`);
      const given = asked.map((t) => (t === BLANK ? BLANK : String(t).toUpperCase()));
      const kept = takeFromRack(g.racks[seat], given);
      let from = g.bag;
      if (!g.bag.length) {
        const rivals = activeSeats(g).filter((s) => s !== seat && g.racks[s].length);
        const victim = rivals.length === 1 ? rivals[0] : p.victim;
        if (victim === undefined || !rivals.includes(victim)) throw new MoveError("Choose who to swap with.");
        from = g.racks[victim];
        move.victim = victim;
      }
      if (given.length > from.length) {
        throw new MoveError(`There ${from.length === 1 ? "is only 1 tile" : `are only ${from.length} tiles`} to swap with.`);
      }
      // Everything is drawn before anything is handed over, so you can't get your own tiles back.
      const got = given.map(() => from.splice(opts.rng(from.length), 1)[0]);
      from.push(...given.map(originalTile));
      if (from === g.bag) shuffle(g.bag, opts.rng);
      g.racks[seat] = [...kept, ...got.map(originalTile)];
      move.count = given.length;
      break;
    }
    case "encore": w.encore = true; break;
    default: throw new MoveError("Unknown card.");
  }
  w.hands[seat].splice(held, 1);
  w.used = true;
  g.moves.push(move);
  return move;
}

/** What a card did, in words: "used Bomb and wiped out 5 tiles". */
export function describeCard(m: Move, nameOf: (seat: number) => string): string {
  const used = `used ${WILD_INFO[m.card!].name}`;
  switch (m.card) {
    case "bomb":
    case "quake": return `${used} and wiped out ${m.count} tile${m.count === 1 ? "" : "s"}`;
    case "alchemist": return m.from ? `${used} and turned ${m.from} into ${m.to}` : `${used} and changed a tile on the rack`;
    case "thief": return `${used} and swapped ${(m.count ?? 1) === 1 ? "a tile" : `${m.count} tiles`} with ${m.victim === undefined ? "the bag" : nameOf(m.victim)}`;
    default: return `${used} for an extra turn`;
  }
}

/** " and found a mystery card", when a play covered mystery squares. */
export function describeFound(m: Move): string {
  const n = m.found ?? 0;
  const found = n ? `, found ${n === 1 ? "a mystery card" : `${n} mystery cards`}` : "";
  return found + (m.lost ? `, lost ${m.lost === 1 ? "a card" : `${m.lost} cards`} (hand full)` : "");
}

export function applyExchange(g: GameState, seat: number, letters: string[], rng: Rng, now = Date.now()): Move {
  assertTurn(g, seat);
  if (letters.length === 0) throw new MoveError("Choose tiles to exchange.");
  const { rackSize } = rulesOf(g);
  if (g.bag.length < rackSize) {
    throw new MoveError(`You can only exchange when the bag has at least ${rackSize} tiles.`);
  }
  const norm = letters.map((l) => (l === BLANK ? BLANK : String(l).toUpperCase()));
  const kept = takeFromRack(g.racks[seat], norm);
  const drawn = g.bag.splice(0, norm.length);
  g.bag.push(...norm.map(originalTile));
  shuffle(g.bag, rng);
  g.racks[seat] = [...kept, ...drawn];
  const move: Move = { seat, kind: "exchange", score: 0, at: now, count: norm.length };
  g.moves.push(move);
  afterScoreless(g);
  return move;
}

export function applyPass(g: GameState, seat: number, now = Date.now()): Move {
  assertTurn(g, seat);
  const move: Move = { seat, kind: "pass", score: 0, at: now };
  g.moves.push(move);
  afterScoreless(g);
  return move;
}

/** A player leaves the game. Allowed at any time, not only on their turn. */
export function applyResign(g: GameState, seat: number, now = Date.now()): Move {
  if (g.status !== "active") throw new MoveError("This game has finished.");
  if (g.resigned[seat]) throw new MoveError("You have already left this game.");
  g.resigned[seat] = true;
  const move: Move = { seat, kind: "resign", score: 0, at: now };
  g.moves.push(move);
  if (activeSeats(g).length <= 1) {
    finish(g, "resigned");
  } else if (g.turn === seat) {
    advance(g);
  }
  return move;
}

// ------------------------------------------------------------ player view

export interface GameView {
  id: string;
  version: number;
  variant: Variant;
  liveTries: boolean;
  liveTriesOffBy: string | null;   // name of the player who switched it off
  canEnableLiveTries: boolean;     // only whoever switched it off can turn it back on
  seats: { id: string; name: string; score: number; tiles: number; resigned: boolean }[];
  mySeat: number | null;
  myRack: string[];
  board: Board;
  bagCount: number;
  turn: number;
  nextTurn: number;
  status: GameState["status"];
  end?: EndSummary;
  moves: Move[];
  scorelessStreak: number;
  wild?: WildView;
}

export interface WildView {
  mystery: { r: number; c: number }[]; // where, not what
  counts: number[];                    // cards held, by seat
  hand: WildCard[];                    // mine
  used: boolean;
  encore: boolean;
}

/** Strips hidden information (other racks, bag order) for one player. */
export function viewFor(g: GameState, playerId: string, id: string, version: number): GameView {
  const mySeat = g.seats.indexOf(playerId);
  return {
    id,
    version,
    variant: g.variant ?? "standard",
    liveTries: g.liveTries !== false,
    liveTriesOffBy: g.liveTriesOffBy ? g.names[g.seats.indexOf(g.liveTriesOffBy)] ?? null : null,
    canEnableLiveTries: g.liveTries === false && g.liveTriesOffBy === playerId,
    seats: g.seats.map((pid, i) => ({
      id: pid, name: g.names[i], score: g.scores[i], tiles: g.racks[i].length, resigned: g.resigned[i],
    })),
    mySeat: mySeat >= 0 ? mySeat : null,
    myRack: mySeat >= 0 ? g.racks[mySeat] : [],
    board: g.wild ? g.board.map((row) => row.map((x) => (x?.o ? { l: x.l, b: x.b } : x))) : g.board,
    bagCount: g.bag.length,
    turn: g.turn,
    nextTurn: nextSeat(g, g.turn),
    status: g.status,
    end: g.end,
    moves: g.moves,
    scorelessStreak: g.scorelessStreak,
    ...(g.wild ? { wild: {
      mystery: g.wild.mystery.map(({ r, c }) => ({ r, c })),
      counts: g.wild.hands.map((h) => h.length),
      hand: mySeat >= 0 ? g.wild.hands[mySeat] : [],
      used: g.wild.used,
      encore: g.wild.encore,
    } } : {}),
  };
}
