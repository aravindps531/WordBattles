import { describe, expect, it } from "vitest";
import { applyChessMove, capturedPieces, createChessGame, turnOf } from "../src/shared/chess";

function play(ucis: string[]) {
  const g = createChessGame({ id: "a", name: "A" }, { id: "b", name: "B" });
  for (const u of ucis) applyChessMove(g, turnOf(g), u);
  return g;
}

describe("captured pieces", () => {
  it("nothing taken at the start; ordinary captures are credited to the right side", () => {
    expect(capturedPieces(play([]).fens)).toEqual({ w: [], b: [] });
    const g = play(["e2e4", "d7d5", "e4d5", "d8d5", "b1c3", "d5e5"]);
    expect(capturedPieces(g.fens)).toEqual({ w: ["p"], b: ["p"] });
    expect(capturedPieces(g.fens.slice(0, 4))).toEqual({ w: ["p"], b: [] }); // stepping back
  });
  it("counts en passant", () => {
    expect(capturedPieces(play(["e2e4", "a7a6", "e4e5", "d7d5", "e5d6"]).fens).w).toEqual(["p"]);
  });
  it("a promotion with capture is one piece taken, and the pawn isn't shown as lost", () => {
    const g = play(["a2a4", "b7b5", "a4b5", "a7a6", "b5a6", "h7h6", "a6a7", "h6h5", "a7b8q"]);
    expect(capturedPieces(g.fens)).toEqual({ w: ["p", "p", "n"], b: [] });
  });
});
