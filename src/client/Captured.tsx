import { capturedPieces, other, type Color } from "../shared/chess";

const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAMES: Record<string, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen" };

export function pieceUrl(color: Color, type: string) {
  return `/pieces/${color}${type.toUpperCase()}.svg`;
}

/** White's material lead (negative when Black is ahead). */
function materialLead(fen: string): number {
  let lead = 0;
  for (const ch of fen.split(" ")[0]) {
    const v = VALUES[ch.toLowerCase()];
    if (v) lead += ch === ch.toLowerCase() ? -v : v;
  }
  return lead;
}

/** The pieces `by` has taken up to the last of `fens`, and their points lead if they're ahead. */
export function Captured({ fens, by }: { fens: string[]; by: Color }) {
  const taken = capturedPieces(fens)[by];
  const lead = materialLead(fens[fens.length - 1]) * (by === "w" ? 1 : -1);
  const groups = ["q", "r", "b", "n", "p"].map((t) => ({ t, n: taken.filter((x) => x === t).length })).filter((g) => g.n);
  const label = groups.length
    ? `Pieces taken: ${groups.map((g) => `${g.n} ${NAMES[g.t]}${g.n > 1 ? "s" : ""}`).join(", ")}`
    : "No pieces taken";
  return (
    <span class="captured" role="img" aria-label={label} title={label}>
      {groups.map(({ t, n }) => (
        <span key={t} class="cap-group">
          {Array.from({ length: n }, (_, i) => <img key={i} src={pieceUrl(other(by), t)} alt="" />)}
        </span>
      ))}
      {lead > 0 && <span class="adv">+{lead}</span>}
    </span>
  );
}
