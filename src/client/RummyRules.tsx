import { FIRST_DROP, LATER_DROP, MAX_POINTS } from "../shared/rummy";
import { RummyFace } from "./RummyCard";

/** A row of example cards. 7s are wild in every example. */
function Eg({ c, ok, children }: { c: string; ok?: boolean; children?: preact.ComponentChildren }) {
  return (
    <div class="eg">
      <span class="eg-cards">{c.split(" ").map((x, i) => (x === "|" ? <span key={i} class="eg-gap" /> : <RummyFace key={i} c={x === "*" ? "*j1" : x + "1"} wild="7" />))}</span>
      <span class="eg-text">{ok !== undefined && <b class={ok ? "yes" : "no"}>{ok ? "\u2713 Yes. " : "\u2717 No. "}</b>}{children}</span>
    </div>
  );
}

export function RummyRules() {
  return (
    <div class="rules">
      <h4>The aim</h4>
      <p>Arrange all 13 of your cards into groups before anyone else does, then declare. Whoever declares scores 0. Everyone else scores points for the cards they couldn't group. After the last deal, the <b>lowest total wins</b>.</p>

      <h4>What you need to declare</h4>
      <ol>
        <li>At least <b>two sequences</b>.</li>
        <li>At least one of them must be a <b>pure sequence</b> (no joker standing in for another card).</li>
        <li><b>Every other card</b> must be in a sequence or a set.</li>
      </ol>
      <Eg c="4h 5h 6h | 8s 9s * Js | Kh Kd Ks | 3c 3d 7h" ok>A full hand: a pure sequence, a second sequence using a joker, and two sets.</Eg>

      <h4>Sequences</h4>
      <p>Three or more cards in a row, all of the same suit. The ace can go before the 2 or after the king, but not both.</p>
      <Eg c="4h 5h 6h" ok>Pure sequence.</Eg>
      <Eg c="Qs Ks As" ok>Pure sequence. The ace is high here.</Eg>
      <Eg c="9c * Jc" ok>A sequence, but not pure: the joker stands in for the 10.</Eg>
      <Eg c="Kd Ad 2d" ok={false}>You can't go round the corner.</Eg>
      <Eg c="4h 5h 6d" ok={false}>The suits don't match.</Eg>

      <h4>Sets</h4>
      <p>Three or four cards of the same rank, all in different suits.</p>
      <Eg c="9s 9h 9c" ok>A set.</Eg>
      <Eg c="Qs * Qd" ok>A set with a joker.</Eg>
      <Eg c="9s 9s 9h" ok={false}>There are two decks, so you can hold two of the same card, but only one can go in a set.</Eg>

      <h4>Jokers</h4>
      <ul>
        <li>There are two <b>printed jokers</b> in the pack.</li>
        <li>Each deal, one card is turned up beside the deck. Every card of that rank is a <b>wild joker</b> for the deal, marked with a star. If a printed joker is turned up, aces are wild.</li>
        <li>A joker can stand in for any card, and counts 0 points if you're left with it.</li>
        <li>A wild card can also be used as itself. That keeps a sequence pure:</li>
      </ul>
      <Eg c="6c 7c 8c" ok>Still pure, even though 7s are wild here, because the 7 is just being a 7.</Eg>

      <h4>Your turn</h4>
      <ol>
        <li><b>Take one card:</b> the top of the deck (hidden), or the top of the open pile.</li>
        <li><b>Discard one card</b> onto the open pile, or declare.</li>
      </ol>
      <p>You can't discard the card you just took from the open pile. You also can't take a joker from the open pile, unless it's the first card turned up at the start of the deal. If the deck runs out, the open pile is shuffled and used again.</p>

      <h4>Declaring</h4>
      <p>After you draw, choose the one card you don't need. If the other 13 are all grouped, the <b>Declare</b> button lights up. The app checks your hand, so you can't make a wrong declaration.</p>

      <h4>Points</h4>
      <table class="rules-table"><tbody>
        <tr><td>Ace, king, queen, jack, 10</td><td>10 each</td></tr>
        <tr><td>2 to 9</td><td>the number on the card</td></tr>
        <tr><td>Jokers, printed or wild</td><td>0</td></tr>
        <tr><td>Most you can score in a deal</td><td>{MAX_POINTS}</td></tr>
      </tbody></table>
      <p>What counts against you when someone else declares:</p>
      <ul>
        <li><b>No pure sequence:</b> every card counts, even cards in sets and other sequences. So get your pure sequence first.</li>
        <li><b>A pure sequence but no second sequence:</b> everything outside the pure sequence counts.</li>
        <li><b>Two sequences, one of them pure:</b> only cards in no group count.</li>
        <li>If you never got a turn in the deal, you score {FIRST_DROP} at most.</li>
      </ul>

      <h4>Dropping out of a deal</h4>
      <p>If your cards look hopeless, you can drop at the start of your turn, before you draw. It costs <b>{FIRST_DROP} points</b> on your first turn and <b>{LATER_DROP}</b> after that. You're back in for the next deal. If everyone else drops, the last player left wins the deal.</p>

      <h4>On this screen</h4>
      <ul>
        <li><b>Tap</b> a card to choose it, <b>drag</b> to move it, or tap <b>Sort</b> to group your hand for you.</li>
        <li>A <b>solid line</b> under cards marks a group that counts. A <b>dotted line</b> marks a group that won't count until you have the sequences you need.</li>
        <li>The two ticks above your cards show whether you have your pure sequence and your second sequence, with the points you'd score now.</li>
        <li>Cards someone took from the open pile stay face up beside their name, because everyone saw them taken.</li>
        <li>You can take your turn whenever you like. You'll get a notification when it's your turn.</li>
      </ul>
      <p class="muted small">Families play this in slightly different ways. These are the rules the app uses.</p>
    </div>
  );
}
