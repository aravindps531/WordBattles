import { beforeEach, describe, expect, it } from "vitest";
import {
  agreeDraw, canUndo, deleteGame, getGame, isComputersTurn, listGames, newGame, playMove, resignGame,
  saveGame, turnOf, undo, useStore,
} from "../src/client/offline/localGames";

const mem = new Map<string, string>();
useStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) });
beforeEach(() => mem.clear());

describe("offline chess on one device", () => {
  it("two players take turns and the game is saved on the device", () => {
    const g = newGame({ mode: "pvp", whiteName: "Aravind", blackName: "Aditi" });
    playMove(g, "e2e4");
    playMove(g, "e7e5");
    saveGame(g);
    const back = getGame(g.id)!;
    expect(back.state.moves.map((m) => m.san)).toEqual(["e4", "e5"]);
    expect(back.state.white.name).toBe("Aravind");
    expect(turnOf(back.state)).toBe("w");
    expect(listGames()).toHaveLength(1);
    deleteGame(g.id);
    expect(listGames()).toHaveLength(0);
  });

  it("rejects illegal moves and moves out of turn order", () => {
    const g = newGame({ mode: "pvp", whiteName: "", blackName: "" });
    expect(g.state.white.name).toBe("White");
    expect(() => playMove(g, "e2e5")).toThrow();
    expect(() => playMove(g, "e7e5")).toThrow();
  });

  it("undo in a two-player game takes back one move, even after checkmate", () => {
    const g = newGame({ mode: "pvp", whiteName: "A", blackName: "B" });
    for (const m of ["f2f3", "e7e5", "g2g4", "d8h4"]) playMove(g, m);
    expect(g.state.status).toBe("finished");
    expect(canUndo(g)).toBe(true);
    undo(g);
    expect(g.state.status).toBe("active");
    expect(g.state.result).toBeUndefined();
    expect(g.state.moves).toHaveLength(3);
    expect(turnOf(g.state)).toBe("b");
  });

  it("undo against the computer also takes back its reply", () => {
    const g = newGame({ mode: "cpu", whiteName: "Aditi", blackName: "", cpuLevel: 2, humanColor: "w" });
    expect(isComputersTurn(g)).toBe(false);
    playMove(g, "e2e4");
    expect(isComputersTurn(g)).toBe(true);
    expect(canUndo(g)).toBe(true);
    playMove(g, "e7e5"); // the computer's reply
    undo(g);
    expect(g.state.moves).toHaveLength(0);
    expect(turnOf(g.state)).toBe("w");
    expect(canUndo(g)).toBe(false);
  });

  it("playing Black against the computer: the computer moves first and can't be undone alone", () => {
    const g = newGame({ mode: "cpu", whiteName: "", blackName: "Aditi", cpuLevel: 1, humanColor: "b" });
    expect(g.state.white.name).toMatch(/Computer/);
    expect(isComputersTurn(g)).toBe(true);
    playMove(g, "d2d4"); // computer
    expect(canUndo(g)).toBe(false);
    playMove(g, "d7d5"); // human
    playMove(g, "c2c4"); // computer
    undo(g);
    expect(g.state.moves.map((m) => m.san)).toEqual(["d4"]);
    expect(turnOf(g.state)).toBe("b");
  });

  it("resign and agreed draw end the game", () => {
    const g = newGame({ mode: "pvp", whiteName: "A", blackName: "B" });
    resignGame(g, "w");
    expect(g.state.result).toBe("0-1");
    const h = newGame({ mode: "pvp", whiteName: "A", blackName: "B" });
    agreeDraw(h);
    expect(h.state.result).toBe("1/2-1/2");
  });
});
