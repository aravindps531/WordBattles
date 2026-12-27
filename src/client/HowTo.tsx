import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

export type HowToKey = "words" | "chess" | "go" | "sea" | "gin" | "rummy" | "poker";
const storageKey = (k: HowToKey) => `swb-howto-hidden-${k}`;

function isHidden(k: HowToKey): boolean {
  try { return localStorage.getItem(storageKey(k)) === "1"; } catch { return false; }
}

/** Shows the guide automatically until the player chooses not to; the "?" button reopens it. */
export function useHowTo(k: HowToKey) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!isHidden(k)) setOpen(true); }, [k]);
  return { open, show: () => setOpen(true), close: () => setOpen(false) };
}

export function HowToButton({ onClick, label = "?" }: { onClick: () => void; label?: string }) {
  return <button class={`btn help-btn ${label === "?" ? "" : "wide-help"}`} onClick={onClick} aria-label="How to play">{label}</button>;
}

export function HowToPanel({ k, title, onClose, children }: { k: HowToKey; title: string; onClose: () => void; children: ComponentChildren }) {
  const [dontShow, setDontShow] = useState(isHidden(k));
  const close = () => {
    try { localStorage.setItem(storageKey(k), dontShow ? "1" : "0"); } catch { /* ignore */ }
    onClose();
  };
  return (
    <div class="modal-back" onClick={close}>
      <div class={`modal howto ${k}-howto`} role="dialog" aria-label={`How to play ${title}`} onClick={(e) => e.stopPropagation()}>
        <h3>How to play {title}</h3>
        <div class="howto-body">{children}</div>
        <label class="setting">
          <input type="checkbox" checked={dontShow} onChange={(e) => setDontShow((e.target as HTMLInputElement).checked)} />
          Don't show this again (the {k === "gin" || k === "rummy" ? "Rules" : "?"} button brings it back)
        </label>
        <button class="btn primary wide" onClick={close}>Start playing</button>
      </div>
    </div>
  );
}

export function WordsHowTo() {
  return (
    <ul>
      <li><b>Goal:</b> score the most points by making words on the board, crossword style.</li>
      <li><b>Placing tiles:</b> tap a square, then tap your letters; they flow to the right. Tap the square again to go downwards. You can also tap a letter, then a square. Tap a placed tile to take it back.</li>
      <li>The first word must cover the centre star. After that, every word must connect to tiles already on the board.</li>
      <li>The line above your tiles shows the score as you go, and turns red if a word isn't valid. Invalid words never cost you a turn.</li>
      <li><b>Bonus squares:</b> 2L / 3L double or triple a letter; 2W / 3W double or triple the whole word. Using all 7 tiles earns 50 extra points.</li>
      <li><b>Blank tiles</b> can be any letter and score 0.</li>
      <li>Not happy with your letters? <b>Swap</b> some (only while the bag has 7 or more) or <b>Pass</b>.</li>
      <li><b>End:</b> when someone uses their last tile and the bag is empty, or after 6 turns in a row with no score. Leftover tiles count against you.</li>
      <li><b>Mega Word Battle</b> is the big-board version: 21×21 squares, 225 tiles (5 blanks), 8 tiles on your rack, and quadruple squares (4L, 4W). Using all 8 tiles earns 50 extra points. On a phone, use <b>Zoom</b> and scroll to move around the board.</li>
      <li><b>Mega Wild</b> adds mystery squares that hide wildcards. Tap <b>Cards</b> at the top of the game to see what each one does.</li>
    </ul>
  );
}

export function ChessHowTo() {
  return (
    <ul>
      <li>Standard chess rules. Tap one of your pieces to see where it can go (dots), then tap a dot to move.</li>
      <li>With "confirm each move" on, you'll see the move on the board first; press <b>Play</b> to send it.</li>
      <li>Castling, en passant and promotion all work as usual. You choose the piece when a pawn promotes.</li>
      <li>Draws happen automatically for stalemate, repeating the same position three times, the 50-move rule, or too few pieces to checkmate.</li>
      <li>You can <b>offer a draw</b>, <b>resign</b>, or <b>ask to take back</b> your last move before your opponent replies (they must agree).</li>
      <li>Use the arrows to replay earlier moves. Against the computer, <b>Undo</b> works straight away.</li>
      <li>After a game, <b>Review</b> shows mistakes (?), blunders (??) and the better moves.</li>
    </ul>
  );
}

export function GoHowTo() {
  return (
    <ul>
      <li><b>Goal:</b> control more of the board than your opponent. Black plays first (White first in handicap games).</li>
      <li><b>Placing a stone:</b> tap a point where the lines cross, then tap again or press <b>Play</b> to confirm. Stones never move once placed.</li>
      <li><b>Capturing:</b> stones next to each other along the lines form a group. A group with no empty points next to it is captured and removed.</li>
      <li>You can't place a stone where it would have no empty neighbours, unless it captures something.</li>
      <li><b>Ko:</b> you can't make a move that repeats an earlier board position; play somewhere else first.</li>
      <li><b>Ending:</b> when neither of you can gain more, both <b>Pass</b>. Then tap any groups that are surrounded and would be captured anyway (dead stones) and press <b>Accept score</b>. If you disagree, press <b>Resume play</b> and settle it on the board.</li>
      <li><b>Scoring:</b> your stones plus empty points you surround. White gets 7.5 extra points (komi) for moving second.</li>
      <li>Turn on <b>Beginner hints</b> to see which stones are in danger (red) or can be captured (green).</li>
    </ul>
  );
}

export function PokerHowTo() {
  return (
    <ul>
      <li><b>Goal:</b> win chips by having the best hand, or by getting everyone else to fold. They're play chips only.</li>
      <li><b>Sitting down:</b> everyone has a million chips. Bring 200 to 2,000 to the table. You can top back up to 2,000 at any time, and winnings can take you higher.</li>
      <li><b>Each hand:</b> you get two cards only you can see. Five shared cards arrive in stages (three, then one, then one), with betting before and after each stage. Your best five of the seven count.</li>
      <li><b>Blinds:</b> two players put in 5 and 10 before the cards are dealt, so there's always something to play for.</li>
      <li><b>On your turn:</b> <b>Check</b> (free, but only if nobody has bet), <b>Call</b> (match the bet), <b>Raise</b> or <b>Fold</b>. The line above your cards tells you what you have.</li>
      <li><b>All in:</b> if you run out of chips mid-hand you stay in, and can win only as much as you matched from each player.</li>
      <li><b>Showing:</b> the winner of a showdown shows their cards. Everyone else can keep theirs secret.</li>
      <li><b>Next hand:</b> it deals itself a few seconds after the last one. Need a break? Tap <b>Sit out</b>.</li>
      <li><b>Coming and going:</b> sit down or leave between hands. If someone has wandered off, <b>Nudge</b> them; after a minute you can play on without them (they check if it's free, otherwise fold).</li>
      <li><b>Computer players:</b> anyone sitting can add up to three, and remove them again. They play a solid game and see only their own cards, just like you.</li>
      <li><b>Hands, best first:</b> royal flush, straight flush (five in a row, same suit), four of a kind, full house (three and two), flush (five of one suit), straight (five in a row), three of a kind, two pair, pair, high card.</li>
    </ul>
  );
}

export function GinHowTo() {
  return (
    <ul>
      <li><b>Goal:</b> be first to 100 points, over as many deals as it takes. In each deal, turn your ten cards into groups and leave as few points unmatched as you can.</li>
      <li><b>Groups</b> are three or four of the same rank (7 7 7), or three or more in a row of one suit (4 5 6 of hearts). The ace is low only: A 2 3 counts, Q K A doesn't. A card can be in only one group.</li>
      <li><b>Unmatched points:</b> an ace is 1, jacks, queens and kings are 10, the rest are their number. The total is always shown above your cards, and coloured lines mark your groups.</li>
      <li><b>Your turn:</b> draw from the deck or take the top discard, then discard one card. You can't put back the card you just took from the pile.</li>
      <li><b>The start of a deal:</b> the opening card is offered to the player who didn't deal, then to the dealer. If both pass, the first player draws from the deck.</li>
      <li><b>Knock</b> to end the deal when your discard leaves 10 unmatched points or fewer. You win the difference between your totals.</li>
      <li><b>Laying off:</b> after a knock, the other player's leftover cards are added to the knocker's groups wherever they fit. This is done for you.</li>
      <li><b>Undercut:</b> if the other player ends up with the same total or lower, they win the difference plus 25 instead.</li>
      <li><b>Gin:</b> go out with nothing unmatched and you win the other player's total plus 25. They can't lay off and can't undercut you.</li>
      <li>If only two cards are left in the deck, the deal ends with no score.</li>
      <li><b>Your cards:</b> tap one to choose it, drag to move it, or tap <b>Sort</b> to group them.</li>
      <li>Cards your opponent picked from the pile are shown face up until they discard them, because you both saw them taken. Everything else stays hidden until the deal ends.</li>
    </ul>
  );
}

export function SeaHowTo() {
  return (
    <ul>
      <li><b>Goal:</b> sink all of your opponent's ships before they sink yours.</li>
      <li><b>Setup:</b> tap a ship in the list, then tap the grid to place it. Tap a placed ship to turn it around. <b>Random fleet</b> does it for you. Ships may touch. Press <b>Ready</b> when done; your opponent never sees where they are.</li>
      <li><b>Firing (Salvo rule):</b> each turn you fire one shot for every ship you still have afloat. Tap squares on the enemy grid to aim, then press <b>Fire</b>.</li>
      <li><b>Results:</b> a red mark is a hit, a dot is a miss. When a ship is sunk it's announced and shown on the grid.</li>
      <li>Losing ships means fewer shots, so protect your fleet by sinking theirs first.</li>
      <li><b>Equal turns:</b> if the player who fired first sinks the whole fleet, the other player gets one last salvo. If that sinks everything too, it's a draw.</li>
    </ul>
  );
}
