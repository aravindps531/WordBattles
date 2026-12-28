/** Mega Wild: the card guide, the cards in hand, aiming them, and the full-screen reveal when a rival plays one. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "preact/hooks";
import { BLANK, THIEF_LIMIT, WILD_HAND_LIMIT, WILD_INFO, type WildCard } from "../shared/constants";
import { cardArea, wordsThrough, type Board, type CardPlay, type Move, type WildView } from "../shared/engine";

const CARDS: WildCard[] = ["bomb", "quake", "thief", "alchemist", "encore"];
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

const ART: Record<WildCard, preact.JSX.Element> = {
  bomb: <><circle cx="21" cy="29" r="13" /><path d="M29 18l5-5M34 13q5-4 8 1" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" /><path d="M42 6v4M46 14h-3M46 8l-3 3" stroke="#ffd257" stroke-width="2.5" stroke-linecap="round" /></>,
  quake: <path d="M4 30h9l4-14 6 24 6-32 5 26 3-8h7" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" />,
  thief: <><path d="M6 20q18-10 36 0v6q-6 9-14 4-4-3-8 0-8 5-14-4z" /><circle cx="16" cy="23" r="3" fill="#ffd257" /><circle cx="32" cy="23" r="3" fill="#ffd257" /></>,
  alchemist: <><path d="M18 6h12M20 7v12L9 38q-2 5 3 5h24q5 0 3-5L28 19V7" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" /><path d="M14 33h20l4 7H10z" /><circle cx="24" cy="26" r="2.5" /></>,
  encore: <><path d="M38 24a14 14 0 1 1-5-11" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" /><path d="M35 4v11H24z" /></>,
};

export function CardArt({ card }: { card: WildCard }) {
  return <svg class="wild-art" viewBox="0 0 48 48" fill="currentColor" aria-hidden="true">{ART[card]}</svg>;
}

// ------------------------------------------------------------------ guide

/** Opens by itself the first time each game is opened on this device. */
export function useWildGuide(gameId: string, on: boolean) {
  const key = `swb-wild-guide-${gameId}`;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!on) return;
    try { if (localStorage.getItem(key) !== "1") setOpen(true); } catch { setOpen(true); }
  }, [key, on]);
  const close = () => {
    setOpen(false);
    try { localStorage.setItem(key, "1"); } catch { /* ignore */ }
  };
  return { open: on && open, show: () => setOpen(true), close };
}

export function WildGuide({ onClose }: { onClose: () => void }) {
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="modal howto wild-guide" role="dialog" aria-label="Mega Wild cards" onClick={(e) => e.stopPropagation()}>
        <h3>Mega Wild: the five cards</h3>
        <div class="howto-body">
          <p>Twelve purple <b class="mystery-key">?</b> squares each hide a card. Cover one with a word and the card is yours to use on a later turn.</p>
          <ul class="wild-list">
            {CARDS.map((c) => (
              <li key={c}><span class={`wild-badge ${c}`}><CardArt card={c} /></span><span><b>{WILD_INFO[c].name}</b><br />{WILD_INFO[c].text}</span></li>
            ))}
          </ul>
          <p class="small">Use a card at the start of your turn, then play your word as usual. One card per turn. You can hold {WILD_HAND_LIMIT}; if your hand is full, any more you find are lost, so use them. Points already scored are never taken away.</p>
        </div>
        <button class="btn primary wide" onClick={onClose}>Got it</button>
      </div>
    </div>
  );
}

/** The fuller explanation shown when a card in hand is tapped. */
const HOW: Record<WildCard, string> = {
  bomb: "You'll choose where: tap the middle square of the area on the board. You see how many tiles it hits before you set it off.",
  quake: "You'll choose row or column, then tap a square in the line you want. You see how many tiles it clears before you confirm.",
  thief: "You'll choose 1, 2 or 3 of your tiles to give away, and get the same number back. It's a good way to get rid of awkward letters.",
  alchemist: "You'll tap a letter on the board, then pick the new one. You're told if the change isn't allowed before you confirm.",
  encore: "Nobody else plays in between your two turns. If you pass or swap instead of playing a word, the card is wasted.",
};

/** What one card does, with the button to use it. Reading it costs nothing. */
function CardInfo({ card, blocked, onUse, onClose }: { card: WildCard; blocked: string | null; onUse: () => void; onClose: () => void }) {
  useLayoutEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const { name, text } = WILD_INFO[card];
  return (
    <div class="modal-back" onClick={onClose}>
      <div class={`modal card-info ${card}`} role="dialog" aria-modal="true" aria-label={`What ${name} does`} onClick={(e) => e.stopPropagation()}>
        <p class="wild-aim-head"><span class={`wild-badge ${card}`}><CardArt card={card} /></span><b>{name}</b></p>
        <p class="card-does">{text}</p>
        <p>{HOW[card]}</p>
        <p class="muted small">{blocked ?? "Use it before you play your word. One card per turn."}</p>
        <div class={`actions ${blocked ? "" : "two"}`}>
          <button class="btn" onClick={onClose}>{blocked ? "Close" : "Not now"}</button>
          {!blocked && <button class="btn primary" onClick={onUse}>Use {name}</button>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ playing a card

interface Aim { card: WildCard; r?: number; c?: number; axis: "row" | "col"; letter?: string; give?: number[]; victim?: number } // give: places in the rack

export interface UseWildOpts {
  wild: WildView | undefined;
  board: Board;
  rack: string[];
  bagCount: number;
  rivals: { seat: number; name: string; tiles: number }[]; // still in the game and holding tiles
  myTurn: boolean;
  version: number;
  isWord: ((w: string) => boolean) | null;
  onStart: () => void;                      // take back any tiles being tried
  onUse: (p: CardPlay) => void;
}

export function useWild(o: UseWildOpts) {
  const [aim, setAim] = useState<Aim | null>(null);
  const [info, setInfo] = useState<WildCard | null>(null);
  const closeInfo = useCallback(() => setInfo(null), []);
  useEffect(() => setAim(null), [o.version, o.myTurn]);

  const area = useMemo(() => {
    if (!aim || aim.r === undefined || aim.c === undefined) return new Set<string>();
    const cells = aim.card === "alchemist" ? [{ r: aim.r, c: aim.c }] : cardArea(o.board.length, aim.card, aim.r, aim.c, aim.axis);
    return new Set(cells.map((s) => `${s.r},${s.c}`));
  }, [aim, o.board]);

  /** Returns true when the tap was used for aiming a card. */
  const onCell = (r: number, c: number): boolean => {
    if (!aim) return false;
    if (aim.card === "alchemist") { if (o.board[r][c]) setAim({ ...aim, r, c, letter: undefined }); }
    else if (aim.card === "quake" && aim.r === r && aim.c === c) setAim({ ...aim, axis: aim.axis === "row" ? "col" : "row" });
    else if (aim.card === "bomb" || aim.card === "quake") setAim({ ...aim, r, c });
    return true;
  };

  if (!o.wild) return { aiming: false, area, onCell, panel: null };
  const w = o.wild;

  let panel: preact.JSX.Element | null;
  if (aim) {
    const hits = [...area].filter((k) => { const [r, c] = k.split(",").map(Number); return o.board[r][c]; }).length;
    let hint = "";
    let ready = false;
    let bad = false;
    let full = false; // Thief: no more tiles can be chosen
    const give = aim.give ?? [];
    let action = `Use ${WILD_INFO[aim.card].name}`;
    if (aim.card === "bomb") {
      hint = aim.r === undefined ? "Tap the middle of the area to blow up." : hits ? `This wipes out ${hits} tile${hits === 1 ? "" : "s"}.` : "No tiles there. Tap somewhere else.";
      ready = hits > 0; action = "Blow it up";
    } else if (aim.card === "quake") {
      hint = aim.r === undefined ? `Choose row or column, then tap any square in the ${aim.axis === "row" ? "row" : "column"} you want to clear.` : `${hits ? `This clears ${hits} tile${hits === 1 ? "" : "s"}.` : "No tiles there. Tap another square, or switch between row and column."}`;
      ready = hits > 0; action = `Clear this ${aim.axis === "row" ? "row" : "column"}`;
    } else if (aim.card === "alchemist") {
      const cell = aim.r !== undefined ? o.board[aim.r][aim.c!] : null;
      if (!cell) hint = "Tap the letter on the board you want to change.";
      else if (!aim.letter) hint = `Change ${cell.l} into which letter?`;
      else {
        const next = o.board.map((row, r) => (r === aim.r ? row.map((x, c) => (c === aim.c ? { ...cell, l: aim.letter! } : x)) : row));
        const words = wordsThrough(next, aim.r!, aim.c!);
        const invalid = o.isWord ? words.filter((x) => !o.isWord!(x)) : [];
        bad = invalid.length > 0;
        hint = bad ? `Not in the dictionary: ${invalid.join(", ")}` : `${cell.l} becomes ${aim.letter}${words.length ? `, making ${words.join(" and ")}` : ""}.`;
        ready = !bad; action = "Change it";
      }
    } else {
      const needVictim = o.bagCount === 0 && o.rivals.length > 1;
      const who = o.rivals.find((x) => x.seat === (aim.victim ?? (needVictim ? -1 : o.rivals[0]?.seat)));
      const there = o.bagCount || (who ? who.tiles : Math.max(0, ...o.rivals.map((x) => x.tiles)));
      const n = give.length, most = Math.min(THIEF_LIMIT, there);
      hint = !n ? (most === 1 ? "Which of your tiles do you want to give away?" : `Which of your tiles do you want to give away? Choose up to ${most}.`)
        : needVictim && aim.victim === undefined ? "The bag is empty. Who do you want to swap with?"
        : `You give away ${give.map((i) => (o.rack[i] === BLANK ? "a blank" : o.rack[i])).join(", ")} and get ${n === 1 ? "a random tile" : `${n} random tiles`} from ${o.bagCount ? "the bag" : who?.name ?? "an opponent"}.${n < most ? " You can choose more." : ""}`;
      ready = n > 0 && n <= most && (!needVictim || !!who);
      if (n > most && who) { bad = true; hint = `${who.name} only has ${there} tile${there === 1 ? "" : "s"}. Choose fewer, or swap with someone else.`; }
      action = n > 1 ? `Swap ${n} tiles` : "Swap it";
      full = n >= most;
    }
    panel = (
      <div class={`wild-aim ${aim.card}`} role="group" aria-label={`Using ${WILD_INFO[aim.card].name}`}>
        <p class="wild-aim-head"><span class={`wild-badge ${aim.card}`}><CardArt card={aim.card} /></span><b>{WILD_INFO[aim.card].name}</b></p>
        <p class={`hint ${bad ? "bad" : ""}`} aria-live="polite">{hint}</p>
        {aim.card === "quake" && (
          <div class="pick axis-pick" role="group" aria-label="Row or column">
            {([["row", "\u2194 Row"], ["col", "\u2195 Column"]] as const).map(([axis, label]) => (
              <button key={axis} class={`btn ${aim.axis === axis ? "on" : ""}`} aria-pressed={aim.axis === axis} onClick={() => setAim({ ...aim, axis })}>{label}</button>
            ))}
          </div>
        )}
        {aim.card === "alchemist" && aim.r !== undefined && (
          <div class="letter-grid small">
            {LETTERS.map((l) => (
              <button key={l} class={`btn letter ${aim.letter === l ? "on" : ""}`} disabled={l === o.board[aim.r!][aim.c!]?.l} onClick={() => setAim({ ...aim, letter: l })}>{l}</button>
            ))}
          </div>
        )}
        {aim.card === "thief" && (
          <div class="pick">
            {o.rack.map((t, i) => (
              <button key={i} class={`btn letter ${give.includes(i) ? "on" : ""}`} aria-pressed={give.includes(i)} disabled={full && !give.includes(i)}
                onClick={() => setAim({ ...aim, give: give.includes(i) ? give.filter((x) => x !== i) : [...give, i] })}>{t === BLANK ? "Blank" : t}</button>
            ))}
          </div>
        )}
        {aim.card === "thief" && give.length > 0 && o.bagCount === 0 && o.rivals.length > 1 && (
          <div class="pick">
            {o.rivals.map((x) => (
              <button key={x.seat} class={`btn ${aim.victim === x.seat ? "on" : ""}`} onClick={() => setAim({ ...aim, victim: x.seat })}>{x.name}</button>
            ))}
          </div>
        )}
        <div class="actions two">
          <button class="btn" onClick={() => setAim(null)}>Cancel</button>
          <button class="btn primary" disabled={!ready} onClick={() => {
            const { give: _, ...play } = aim;
            o.onUse(aim.card === "thief" ? { card: "thief", tiles: give.map((i) => o.rack[i]), victim: aim.victim } : play);
          }}>{action}</button>
        </div>
      </div>
    );
  } else {
    const blocked = !o.myTurn ? "You can use it when it's your turn." : w.used ? "You've already used a card this turn." : null;
    panel = (
      <div class="wild-hand" aria-label="Your cards">
        {w.hand.map((c, i) => (
          <button key={i} class={`wild-card ${c} ${blocked ? "resting" : ""}`} aria-haspopup="dialog" onClick={() => setInfo(c)}>
            <CardArt card={c} /><span>{WILD_INFO[c].name}</span>
          </button>
        ))}
        <span class="muted small">
          {w.encore ? "Encore is on: play a word, then go again."
            : w.hand.length ? (blocked ? "Tap a card to see what it does." : "Tap a card to see what it does, or to use it.")
            : "No cards yet. Cover a ? square to find one."}
        </span>
        {info && w.hand.includes(info) && (
          <CardInfo card={info} blocked={blocked} onClose={closeInfo} onUse={() => {
            setInfo(null);
            o.onStart();
            if (info === "encore") o.onUse({ card: info }); // nothing to aim
            else setAim({ card: info, axis: "row" });
          }} />
        )}
      </div>
    );
  }
  return { aiming: !!aim || !!info, area, onCell, panel };
}

/** "2 cards" in a player's score box. */
export function CardCount({ n }: { n: number }) {
  return n ? <span class="pcards">{n} card{n === 1 ? "" : "s"}</span> : null;
}

/** Squares hit by cards since the viewer's last turn, so they can see what changed. */
export function recentHits(moves: Move[], seat: number | null): Set<string> {
  const out = new Set<string>();
  for (const m of cardsSince(moves, seat)) for (const h of m.hit ?? []) out.add(`${h.r},${h.c}`);
  return out;
}

/** Rivals' cards played since this seat's last word, swap or pass. */
function cardsSince(moves: Move[], seat: number | null): Move[] {
  let i = moves.length;
  while (i > 0 && !(seat !== null ? moves[i - 1].seat === seat && moves[i - 1].kind !== "card" : moves.length - i >= 4)) i--;
  return moves.slice(i).filter((m) => m.kind === "card" && m.seat !== seat);
}

/** What a player found or received, worked out from before and after. */
export function gained(before: string[], after: string[]): string[] {
  const left = [...before];
  return after.filter((x) => { const i = left.indexOf(x); if (i < 0) return true; left.splice(i, 1); return false; });
}

/** What a Thief brought back, in words: " You got A, a blank and T." */
export function thiefGot(play: CardPlay, before: string[], after: string[]): string {
  if (play.card !== "thief") return "";
  const got = gained(gained(play.tiles ?? [], before), after).map((t) => (t === BLANK ? "a blank" : t));
  return ` You got ${got.length > 1 ? `${got.slice(0, -1).join(", ")} and ${got[got.length - 1]}` : got[0]}.`;
}

// ------------------------------------------------------------------ the reveal

/**
 * Cards rivals have played that this seat hasn't been shown yet, one at a time.
 * `show` lets one-device games wait until the player has the device.
 */
export function useReveal(gameId: string, moves: Move[] | undefined, seat: number | null, show: boolean) {
  const [, force] = useState(0);
  const key = `swb-wild-seen-${gameId}-${seat ?? "watch"}`;
  let seen = 0;
  try { seen = Number(localStorage.getItem(key)) || 0; } catch { /* ignore */ }
  const next = show && moves ? cardsSince(moves, seat).find((m) => m.at > seen) ?? null : null;
  const dismiss = () => {
    try { if (next) localStorage.setItem(key, String(next.at)); } catch { /* ignore */ }
    force((n) => n + 1);
  };
  return { next, dismiss };
}

const SHOUT: Record<WildCard, string> = { bomb: "Boom!", quake: "Earthquake!", thief: "Thief!", alchemist: "Alchemy!", encore: "Encore!" };

export function Reveal({ move, seat, nameOf, onClose }: { move: Move; seat: number | null; nameOf: (s: number) => string; onClose: () => void }) {
  const card = move.card!;
  const who = nameOf(move.seat);
  const robbed = card === "thief" && move.victim !== undefined && move.victim === seat;
  const n = move.count ?? 0;
  const tiles = (move.hit ?? []).map((h) => h.l ?? "").filter(Boolean);
  useEffect(() => { try { navigator.vibrate?.(card === "bomb" || card === "quake" ? [120, 60, 220] : 80); } catch { /* ignore */ } }, [move]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  const what =
    card === "bomb" ? `${who} set off a Bomb. ${n} tile${n === 1 ? " was" : "s were"} wiped off the board and went back in the bag.`
    : card === "quake" ? `${who} started an Earthquake. A whole line was shaken off the board: ${n} tile${n === 1 ? "" : "s"} went back in the bag.`
    : card === "alchemist" ? `${who} used the Alchemist to turn ${move.from} into ${move.to} on the board.`
    : card === "encore" ? `${who} played an Encore: they play a word, then go again before anyone else.`
    : robbed ? `${who} took ${n > 1 ? `${n} of your tiles at random and left you ${n}` : "one of your tiles at random and left you one"} of theirs. Check your rack.`
    : move.victim !== undefined ? `The bag is empty, so ${who} swapped ${n > 1 ? `${n} tiles` : "a tile"} with ${nameOf(move.victim)}.`
    : `${who} sneaked ${n > 1 ? `${n} tiles` : "a tile"} back into the bag and pulled out ${n > 1 ? `${n} others` : "another"}.`;
  const note = card === "bomb" || card === "quake" ? "Scores don't change. Broken words can stay; the outlined squares are free again, bonuses included." : null;
  return (
    <div class={`reveal ${card}`} role="alertdialog" aria-label={`${WILD_INFO[card].name} played by ${who}`} onClick={onClose}>
      <span class="reveal-flash" aria-hidden="true" />
      <div class="reveal-stage" onClick={(e) => e.stopPropagation()}>
        <div class="reveal-fx" aria-hidden="true">
          <i class="ring" /><i class="ring two" />
          {card === "alchemist"
            ? <span class="morph"><span class="rtile a">{move.from}</span><span class="rtile b">{move.to}</span></span>
            : <span class="reveal-icon"><CardArt card={card} /></span>}
          {tiles.slice(0, 14).map((l, i, all) => {
            const a = (i / all.length) * Math.PI * 2 + 0.4;
            return <span key={i} class="rtile shard" style={{ "--x": `${Math.cos(a) * 46}vmin`, "--y": `${Math.sin(a) * 40}vmin`, "--r": `${(i % 2 ? 1 : -1) * (200 + i * 37)}deg` }}>{l}</span>;
          })}
        </div>
        <h2>{robbed ? "You've been robbed!" : SHOUT[card]}</h2>
        <p class="reveal-what">{what}</p>
        {note && <p class="reveal-note">{note}</p>}
        <button class="btn primary wide" onClick={onClose}>Continue</button>
      </div>
    </div>
  );
}
