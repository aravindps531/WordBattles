import { isJoker, isPrinted } from "../shared/rummy";
import { CardFace } from "./Poker";

/** A card in a two-deck game: printed jokers have their own face, and wild cards carry a star. */
export function RummyFace({ c, wild }: { c: string; wild: string }) {
  if (isPrinted(c)) return <span class="pcard joker" role="img" aria-label="Joker"><b>&#9733;&#xFE0E;</b><small>JOKER</small></span>;
  return <span class={`rcard ${isJoker(c, wild) ? "wild" : ""}`}><CardFace c={c.slice(0, 2)} />{isJoker(c, wild) && <span class="star" role="img" aria-label="wild">&#9733;&#xFE0E;</span>}</span>;
}
