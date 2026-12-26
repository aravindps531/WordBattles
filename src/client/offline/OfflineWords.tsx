import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BLANK, rulesFor, WILD_INFO, type Variant } from "../../shared/constants";
import type { Dictionary } from "../../shared/dictionary";
import { describeFound, evaluatePlacement, MoveError, nextSeat, viewFor, type PlacedTile } from "../../shared/engine";
import { BagCount, moveText, PreviewLine, Tile, TilesLeft } from "../Game";
import { HowToButton, HowToPanel, useHowTo, WordsHowTo } from "../HowTo";
import { CardCount, gained, recentHits, Reveal, useReveal, useWild, useWildGuide, WildGuide } from "../Wild";
import { loadDictionary } from "../words";
import { when } from "./localStore";
import {
  canUndo, leave, newWordsGame, passTurn, playTiles, swapTiles, undo, useCard, wordsStore, type LocalWords,
} from "./localWords";

interface RackItem { id: number; t: string }
interface Pending { r: number; c: number; l: string; item: RackItem }
interface Cursor { r: number; c: number; down: boolean }

let nextId = 1;
const PREMIUM_LABEL = { QW: "4W", TW: "3W", DW: "2W", QL: "4L", TL: "3L", DL: "2L" } as const;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

export function OfflineWords({ backHref }: { backHref: string | null }) {
  const [gameId, setGameId] = useState<string | null>(() => new URLSearchParams(location.search).get("game"));
  const open = (id: string | null) => {
    setGameId(id);
    const u = new URL(location.href);
    if (id) u.searchParams.set("game", id); else u.searchParams.delete("game");
    history.replaceState(null, "", u.toString());
  };
  return gameId && wordsStore.get(gameId)
    ? <WordsTable key={gameId} id={gameId} onExit={() => open(null)} onNew={(g) => open(g.id)} />
    : <Lobby backHref={backHref} onOpen={open} />;
}

/** Starts loading the word list; reports whether it's ready or unavailable. */
function useDictionary() {
  const [dict, setDict] = useState<Dictionary | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    loadDictionary().then((d) => { if (alive) setDict(d); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);
  return { dict, failed };
}

// ------------------------------------------------------------------ lobby

function Lobby({ backHref, onOpen }: { backHref: string | null; onOpen: (id: string) => void }) {
  const [games, setGames] = useState(wordsStore.list);
  const [variant, setVariant] = useState<Variant>("standard");
  const [names, setNames] = useState<string[]>(["", ""]);
  const [hideRacks, setHideRacks] = useState(true);
  const { dict, failed } = useDictionary();

  const start = () => {
    const g = newWordsGame({ names, variant, hideRacks });
    wordsStore.save(g);
    onOpen(g.id);
  };

  return (
    <div class="page offline-lobby">
      {backHref && <a class="back" href={backHref}>&larr; Games</a>}
      <h1 class="title">Word Battles on one device</h1>
      <p class="muted">2 to 4 people pass this device around, no internet needed. Words are checked the same way as online. Games are saved on this device only.</p>
      {!navigator.onLine && <p class="offline-pill">You're offline. Everything here still works.</p>}
      {failed && <p class="error-box">The word list isn't saved on this device yet. Open the site once while connected to the internet, then try again.</p>}

      <section class="card">
        <h2>New game</h2>
        <div class="tabs" role="tablist">
          <button role="tab" aria-selected={variant === "standard"} class={`tab ${variant === "standard" ? "on" : ""}`} onClick={() => setVariant("standard")}>Word Battle</button>
          <button role="tab" aria-selected={variant === "mega"} class={`tab ${variant === "mega" ? "on" : ""}`} onClick={() => setVariant("mega")}>Mega Word Battle</button>
          <button role="tab" aria-selected={variant === "wild"} class={`tab ${variant === "wild" ? "on" : ""}`} onClick={() => setVariant("wild")}>Mega Wild</button>
        </div>
        <p class="muted small">{variant === "wild"
          ? "Mega rules plus 12 mystery squares hiding wildcards: Bomb, Earthquake, Thief, Alchemist and Encore."
          : variant === "mega"
          ? "21×21 board, 8 tiles each, 225 tiles with 5 blanks. Using all 8 tiles earns 50 points."
          : "15×15 board, 7 tiles each. Using all 7 tiles earns 50 points."}</p>
        <div class="names words-names">
          {names.map((n, i) => (
            <label key={i} class="field">Player {i + 1}
              <span class="name-row">
                <input value={n} placeholder={["e.g. PViji", "e.g. Anitha", "e.g. Aditi", "e.g. Aravind"][i]} maxLength={20}
                  onInput={(e) => { const v = (e.target as HTMLInputElement).value; setNames((ns) => ns.map((x, j) => (j === i ? v : x))); }} />
                {names.length > 2 && <button class="link-btn small" aria-label={`Remove player ${i + 1}`} onClick={() => setNames((ns) => ns.filter((_, j) => j !== i))}>Remove</button>}
              </span>
            </label>
          ))}
        </div>
        {names.length < 4 && <button class="btn" onClick={() => setNames((ns) => [...ns, ""])}>Add a player</button>}
        <label class="setting">
          <input type="checkbox" checked={hideRacks} onChange={(e) => setHideRacks((e.target as HTMLInputElement).checked)} />
          Hide each player's tiles until they tap to see them (for passing the device around)
        </label>
        <p class="muted small">The starting order is drawn at random.</p>
        <button class="btn primary wide" disabled={failed && !dict} onClick={start}>Start {variant === "wild" ? "Mega Wild " : variant === "mega" ? "Mega " : ""}game with {names.length} players</button>
      </section>

      {games.length > 0 && (
        <section>
          <h2 class="section-title">Saved on this device</h2>
          <ul class="games">
            {games.map((g) => {
              const s = g.state;
              const status = s.status === "finished"
                ? `Finished: ${(s.end?.winners ?? []).map((w) => s.names[w]).join(" & ")} won`
                : `${s.names[s.turn]}'s turn`;
              return (
                <li key={g.id} class="game-card offline-card">
                  <button class="offline-open" onClick={() => onOpen(g.id)}>
                    <span class="gc-title">{s.variant && s.variant !== "standard" && <span class="mega-tag">{s.variant === "wild" ? "Wild" : "Mega"}</span>} {s.names.join(", ")}</span>
                    <span class="gc-last muted small">{status} &middot; {s.names.map((n, i) => `${n} ${s.scores[i]}`).join(", ")} &middot; {when(g.updatedAt)}</span>
                  </button>
                  <button class="link-btn small danger" onClick={() => {
                    if (confirm("Delete this saved game?")) { wordsStore.remove(g.id); setGames(wordsStore.list()); }
                  }}>Delete</button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ game

function WordsTable({ id, onExit, onNew }: { id: string; onExit: () => void; onNew: (g: LocalWords) => void }) {
  const [game, setGame] = useState<LocalWords>(() => wordsStore.get(id)!);
  const [version, setVersion] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [rack, setRack] = useState<RackItem[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [swapMode, setSwapMode] = useState(false);
  const [swapSel, setSwapSel] = useState<Set<number>>(new Set());
  const [blankAt, setBlankAt] = useState<{ r: number; c: number; item: RackItem } | null>(null);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const { dict, failed } = useDictionary();
  const howTo = useHowTo("words");
  const guide = useWildGuide(id, !!game.state.wild);

  const s = game.state;
  const rules = rulesFor(s.variant);
  const seat = s.turn;
  const active = s.status === "active";
  // The same "view" online players get, seen from the seat whose turn it is.
  const view = useMemo(() => viewFor(s, s.seats[seat], game.id, version), [s, seat, version]);
  const showRack = active && (!game.hideRacks || revealed);

  const [zoomed, setZoomed] = useState(() => window.innerWidth < 700);
  const boardWrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wrap = boardWrapRef.current;
    if (!wrap || rules.size <= 15 || !zoomed) return;
    let tiles: { r: number; c: number }[] = [];
    for (let i = s.moves.length - 1; i >= 0 && !tiles.length; i--) tiles = s.moves[i].tiles ?? [];
    const rs = tiles.length ? tiles.map((t) => t.r) : [rules.center];
    const cs = tiles.length ? tiles.map((t) => t.c) : [rules.center];
    const cell = wrap.scrollWidth / rules.size;
    const r = (Math.min(...rs) + Math.max(...rs) + 1) / 2;
    const c = (Math.min(...cs) + Math.max(...cs) + 1) / 2;
    wrap.scrollTo({ left: c * cell - wrap.clientWidth / 2, top: r * cell - wrap.clientHeight / 2 });
  }, [version, zoomed, rules.size]);

  // A fresh rack whenever the turn changes (new move, undo, new game).
  useEffect(() => {
    setRack(s.racks[seat].map((t) => ({ id: nextId++, t })));
    setPending([]); setSelected(null); setCursor(null); setSwapMode(false); setSwapSel(new Set());
  }, [version, game]);

  const commit = (text?: string, keepOpen = false) => {
    wordsStore.save(game);
    // An Encore keeps the turn, so the same player carries on without the cover.
    if (!keepOpen) setRevealed(false);
    setVersion((v) => v + 1);
    setMessage(text ? { kind: "info", text } : null);
  };
  const run = (f: () => void, after?: () => string | undefined) => {
    try { const encore = s.wild?.encore; f(); commit(after?.(), !!encore && game.state.turn === seat); } catch (e) { setMessage({ kind: "error", text: e instanceof MoveError ? e.message : String((e as Error).message) }); }
  };

  const lastPlay = useMemo(() => {
    for (let i = s.moves.length - 1; i >= 0; i--) if (s.moves[i].kind === "play") return s.moves[i];
    return null;
  }, [s.moves.length, version]);
  const lastTiles = useMemo(() => new Set((lastPlay?.tiles ?? []).map((t) => `${t.r},${t.c}`)), [lastPlay]);
  const pendingAt = useMemo(() => new Map(pending.map((p) => [`${p.r},${p.c}`, p])), [pending]);
  const onRack = rack.filter((i) => !pending.some((p) => p.item.id === i.id));

  const preview = useMemo(() => {
    if (pending.length === 0) return null;
    const tiles: PlacedTile[] = pending.map((p) => ({ r: p.r, c: p.c, l: p.l, b: p.item.t === BLANK }));
    try {
      const res = evaluatePlacement(s.board, tiles, rules);
      const invalid = dict ? [...new Set(res.words.filter((w) => !dict.has(w.word)).map((w) => w.word))] : [];
      return { ok: !!dict && invalid.length === 0, res, invalid, tiles, error: null as string | null };
    } catch (e) {
      return { ok: false, res: null, invalid: [], tiles, error: e instanceof MoveError ? e.message : "Invalid placement" };
    }
  }, [s.board, pending, dict, version]);

  const isFree = (r: number, c: number) =>
    r >= 0 && c >= 0 && r < rules.size && c < rules.size && !s.board[r][c] && !pendingAt.has(`${r},${c}`);
  const advanceCursor = (cur: Cursor, extraTaken?: string): Cursor | null => {
    let { r, c } = cur;
    for (;;) {
      if (cur.down) r++; else c++;
      if (r >= rules.size || c >= rules.size) return null;
      if (isFree(r, c) && `${r},${c}` !== extraTaken) return { ...cur, r, c };
    }
  };
  const place = (r: number, c: number, item: RackItem, letter?: string) => {
    if (item.t === BLANK && !letter) { setBlankAt({ r, c, item }); return false; }
    setPending((ps) => [...ps, { r, c, l: letter ?? item.t, item }]);
    setSelected(null);
    setMessage(null);
    return true;
  };

  const wild = useWild({
    wild: showRack ? view.wild : undefined, board: s.board, rack: s.racks[seat], bagCount: s.bag.length,
    rivals: s.names.map((name, i) => ({ seat: i, name })).filter((x) => x.seat !== seat && !s.resigned[x.seat] && s.racks[x.seat].length > 0),
    myTurn: active, version, isWord: dict ? (w) => dict.has(w) : null,
    onStart: () => { recall(); setSwapMode(false); setMessage(null); },
    onUse: (play) => {
      if (!dict && play.card === "alchemist") { setMessage({ kind: "error", text: "The word list isn't ready yet. Try again in a moment." }); return; }
      const before = [...s.racks[seat]];
      try {
        useCard(game, play, (w) => !!dict?.has(w));
        const got = play.card === "thief" ? gained(before, game.state.racks[seat])[0] ?? play.tile : null;
        wordsStore.save(game); // same player's turn, so their tiles stay in view
        setVersion((v) => v + 1);
        setMessage({ kind: "info", text: `${WILD_INFO[play.card].name} used.${got ? ` You got ${got === BLANK ? "a blank" : got}.` : ""} Now play your word.` });
      } catch (e) { setMessage({ kind: "error", text: (e as Error).message }); }
    },
  });

  const onCell = (r: number, c: number) => {
    if (!showRack || swapMode) return;
    if (wild.onCell(r, c)) return;
    const p = pendingAt.get(`${r},${c}`);
    if (p) { setPending((ps) => ps.filter((x) => x !== p)); return; }
    if (s.board[r][c]) return;
    const sel = selected !== null ? onRack.find((i) => i.id === selected) : undefined;
    if (sel) { if (place(r, c, sel)) setCursor(null); return; }
    if (cursor && cursor.r === r && cursor.c === c) setCursor({ ...cursor, down: !cursor.down });
    else setCursor({ r, c, down: false });
  };
  const onRackTile = (item: RackItem) => {
    if (swapMode) {
      setSwapSel((x) => { const n = new Set(x); if (n.has(item.id)) n.delete(item.id); else n.add(item.id); return n; });
      return;
    }
    if (cursor && isFree(cursor.r, cursor.c)) {
      if (place(cursor.r, cursor.c, item)) setCursor(advanceCursor(cursor, `${cursor.r},${cursor.c}`));
      return;
    }
    setSelected((x) => (x === item.id ? null : item.id));
  };
  const chooseBlank = (letter: string) => {
    if (!blankAt) return;
    place(blankAt.r, blankAt.c, blankAt.item, letter);
    if (cursor && cursor.r === blankAt.r && cursor.c === blankAt.c) setCursor(advanceCursor(cursor, `${cursor.r},${cursor.c}`));
    else setCursor(null);
    setBlankAt(null);
  };
  const recall = () => { setPending([]); setSelected(null); setCursor(null); };
  const shuffleRack = () => setRack((items) => {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  });

  const who = s.names[seat];
  const reveal = useReveal(game.id, s.wild ? s.moves : undefined, seat, showRack && !guide.open);
  const hits = useMemo(() => (s.wild ? recentHits(s.moves, seat) : new Set<string>()), [s, version]);
  const mystery = useMemo(() => new Set((s.wild?.mystery ?? []).map((m) => `${m.r},${m.c}`)), [s, version]);
  const play = () => {
    if (!preview?.ok || !dict) return;
    run(() => playTiles(game, preview.tiles, (w) => dict.has(w)), () => {
      const m = game.state.moves[game.state.moves.length - 1];
      return `${who} played ${m.words?.[0]?.w} for ${m.score}${m.bingo ? ` (all ${rules.rackSize} tiles, +50)` : ""}${describeFound(m)}.${game.state.status === "active" && game.state.turn === seat ? " Encore: go again!" : ""}`;
    });
  };

  // Keyboard support (tablets with keyboards).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!showRack || blankAt || wild.aiming || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toUpperCase();
      if (/^[A-Z]$/.test(k) && cursor && isFree(cursor.r, cursor.c)) {
        const item = onRack.find((i) => i.t === k) ?? onRack.find((i) => i.t === BLANK);
        if (!item) return;
        e.preventDefault();
        place(cursor.r, cursor.c, item, item.t === BLANK ? k : undefined);
        setCursor(advanceCursor(cursor, `${cursor.r},${cursor.c}`));
      } else if (e.key === "Backspace" && pending.length) {
        e.preventDefault();
        const last = pending[pending.length - 1];
        setPending(pending.slice(0, -1));
        setCursor({ r: last.r, c: last.c, down: cursor?.down ?? false });
      } else if (e.key === "Enter" && preview?.ok) {
        e.preventDefault();
        play();
      } else if (e.key === "Escape") {
        setCursor(null); setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const winners = s.end?.winners ?? [];
  const next = nextSeat(s, seat);
  const streakWarn = s.scorelessStreak >= 4
    ? ` ${6 - s.scorelessStreak} more scoreless turn${6 - s.scorelessStreak === 1 ? "" : "s"} ends the game.` : "";
  const lastMove = s.moves[s.moves.length - 1];
  const prevName = game.prev ? game.prev.names[game.prev.turn] : "";

  return (
    <div class="game offline-words">
      <header class="game-top">
        <button class="back link-btn" onClick={onExit}>&larr; Saved games</button>
        <span class="top-right">
          {rules.variant === "mega" && <span class="mega-tag">Mega</span>}
          {s.wild && <button class="btn wild-btn" onClick={guide.show}>Cards</button>}
          <BagCount n={s.bag.length} />
          {rules.size > 15 && <button class="btn zoom-btn" onClick={() => setZoomed((z) => !z)} aria-pressed={zoomed}>{zoomed ? "Fit" : "Zoom"}</button>}
          <HowToButton onClick={howTo.show} />
        </span>
      </header>
      {guide.open && <WildGuide onClose={guide.close} />}
      {reveal.next && <Reveal key={reveal.next.at} move={reveal.next} seat={seat} nameOf={(i) => s.names[i]} onClose={reveal.dismiss} />}
      {howTo.open && !guide.open && !reveal.next && <HowToPanel k="words" title="Word Battles" onClose={howTo.close}><WordsHowTo /></HowToPanel>}

      {!active ? (
        <div class="banner done won">
          <strong>Game over.</strong> {winners.map((w) => s.names[w]).join(" & ")} won!
          {s.end?.reason === "scoreless" && <span class="sub"> Six turns in a row without a score; leftover tiles were deducted.</span>}
          {s.end?.reason === "out" && <span class="sub"> Tiles left on racks were deducted and given to the player who went out.</span>}
        </div>
      ) : (
        <div class="banner mine" aria-live="polite">
          <strong>{who}'s turn.</strong> <span class="sub">Next: {s.names[next]}.{streakWarn}</span>
        </div>
      )}

      <ol class="players" aria-label="Players in turn order">
        {s.seats.map((pid, i) => {
          const isTurn = active && i === seat;
          const isNext = active && i === next && next !== seat;
          const won = !active && winners.includes(i);
          return (
            <li key={pid} class={`player ${isTurn ? "is-turn" : ""} ${isNext ? "is-next" : ""} ${s.resigned[i] ? "resigned" : ""} ${won ? "won" : ""}`}>
              <span class="tag">{isTurn ? "Playing" : isNext ? "Next" : won ? "Winner" : s.resigned[i] ? "Left" : `#${i + 1}`}</span>
              <span class="pname">{s.names[i]}</span>
              <span class="pscore">{s.scores[i]}</span>
              {active && s.wild && <CardCount n={s.wild.hands[i].length} />}
              {active && s.bag.length === 0 && !s.resigned[i] && <TilesLeft n={s.racks[i].length} />}
            </li>
          );
        })}
      </ol>

      <div ref={boardWrapRef} class={`board-wrap ${rules.size > 15 ? "big" : ""} ${rules.size > 15 && zoomed ? "zoomed" : ""}`}>
        <div class="board" role="grid" aria-label="Game board" style={{ "--n": rules.size }}>
          {s.board.map((rowCells, r) => rowCells.map((cell, c) => {
            const key = `${r},${c}`;
            const p = pendingAt.get(key);
            const prem = rules.premiums[r][c];
            const isCursor = cursor && cursor.r === r && cursor.c === c && !p && !cell;
            const cls = ["cell", prem ? `prem-${prem}` : "", r === rules.center && c === rules.center ? "center" : "",
              cell ? "has-tile" : "", p ? "has-pending" : "", !cell && mystery.has(key) ? "mystery" : "",
              hits.has(key) ? "blast" : "", wild.area.has(key) ? "aimed" : "", cell && lastTiles.has(key) ? "last" : "", isCursor ? "cursor" : ""].join(" ");
            return (
              <button key={key} class={cls} onClick={() => onCell(r, c)} aria-label={`Row ${r + 1} column ${c + 1}`}>
                {cell ? <Tile letter={cell.l} blank={!!cell.b} />
                  : p ? <Tile letter={p.l} blank={p.item.t === BLANK} pending />
                  : isCursor ? <span class="arrow">{cursor!.down ? "▼" : "▶"}</span>
                  : mystery.has(key) ? <span class="prem-label">?</span>
                  : prem ? <span class="prem-label">{r === rules.center && c === rules.center ? "★" : PREMIUM_LABEL[prem]}</span>
                  : null}
              </button>
            );
          }))}
        </div>
      </div>

      <div class="panel">
        {message && <p class={message.kind === "error" ? "msg error" : "msg info"} role="status">{message.text}</p>}

        {active && !showRack && (
          <div class="pass-cover">
            <p><strong>Pass the device to {who}.</strong></p>
            <p class="muted small">Everyone else, look away while {who} plays.</p>
            <button class="btn primary wide" onClick={() => { setRevealed(true); setMessage(null); }}>I'm {who}: show my tiles</button>
          </div>
        )}

        {showRack && (
          <>
            {failed && !dict && <p class="hint bad">The word list isn't saved on this device yet, so words can't be checked. Open the site once while online.</p>}
            {!failed && !dict && <p class="hint">Loading the word list...</p>}
            {wild.panel}
            <PreviewLine preview={preview} myTurn swapMode={swapMode} swapCount={swapSel.size} hasCursor={!!cursor} />
            <div class={`rack ${swapMode ? "swapping" : ""}`} aria-label={`${who}'s tiles`} style={{ "--rack": rules.rackSize }}>
              {rack.map((item) => {
                const used = pending.some((p) => p.item.id === item.id);
                return (
                  <button key={item.id} class={`rack-slot ${used ? "used" : ""} ${selected === item.id ? "selected" : ""} ${swapSel.has(item.id) ? "swap-sel" : ""}`}
                    disabled={used} onClick={() => onRackTile(item)} aria-label={item.t === BLANK ? "Blank tile" : `Tile ${item.t}`}>
                    {!used && <Tile letter={item.t === BLANK ? "" : item.t} blank={item.t === BLANK} />}
                  </button>
                );
              })}
              {Array.from({ length: Math.max(0, rules.rackSize - rack.length) }, (_, i) => <span key={`e${i}`} class="rack-slot empty" />)}
            </div>
            {swapMode ? (
              <div class="actions">
                <button class="btn" onClick={() => { setSwapMode(false); setSwapSel(new Set()); }}>Cancel</button>
                <button class="btn primary" disabled={swapSel.size === 0}
                  onClick={() => run(() => swapTiles(game, rack.filter((i) => swapSel.has(i.id)).map((i) => i.t)), () => `${who} swapped ${swapSel.size} tile${swapSel.size === 1 ? "" : "s"}.`)}>
                  Swap {swapSel.size || ""} tile{swapSel.size === 1 ? "" : "s"}
                </button>
              </div>
            ) : (
              <div class="actions">
                <button class="btn" onClick={shuffleRack}>Shuffle</button>
                <button class="btn" onClick={recall} disabled={pending.length === 0}>Recall</button>
                <button class="btn" disabled={s.bag.length < rules.rackSize}
                  title={s.bag.length < rules.rackSize ? `Fewer than ${rules.rackSize} tiles left in the bag` : "Swap tiles"}
                  onClick={() => { recall(); setSwapMode(true); }}>Swap</button>
                <button class="btn" onClick={() => { if (confirm(`${who} passes without playing?`)) run(() => passTurn(game), () => `${who} passed.`); }}>Pass</button>
                <button class="btn primary play" disabled={!preview?.ok} onClick={play}>{preview?.ok ? `Play ${preview.res!.score}` : "Play"}</button>
              </div>
            )}
            {game.hideRacks && <p class="muted small center"><button class="link-btn" onClick={() => { recall(); setRevealed(false); }}>Hide my tiles</button></p>}
          </>
        )}

        {lastMove && (
          <p class="last-move"><span class="swatch" aria-hidden="true" /> Last move: {moveText(view, lastMove, null)}</p>
        )}

        <div class="actions offline-word-actions">
          <button class="btn" disabled={!canUndo(game)} onClick={() => {
            if (confirm(`Undo ${prevName}'s last move?`)) run(() => undo(game), () => `Undid ${prevName}'s move.`);
          }}>Undo last move</button>
          <button class="btn" onClick={() => {
            const g = newWordsGame({ names: s.names, variant: s.variant ?? "standard", hideRacks: game.hideRacks });
            wordsStore.save(g); setGame(g); setRevealed(false); setVersion((v) => v + 1); setMessage(null); onNew(g);
          }}>New game, same players</button>
        </div>

        <details class="history">
          <summary>All moves ({s.moves.length})</summary>
          <ol reversed>
            {[...s.moves].reverse().map((m, i) => <li key={i}>{moveText(view, m, null)}</li>)}
          </ol>
        </details>

        {active && (
          <p class="leave">
            <button class="link-btn" onClick={() => {
              if (confirm(`${who} leaves the game? They can't come back into it.`)) run(() => leave(game), () => `${who} left the game.`);
            }}>{who} leaves the game</button>
          </p>
        )}
      </div>

      {blankAt && (
        <div class="modal-back" onClick={() => setBlankAt(null)}>
          <div class="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Choose a letter for the blank">
            <h3>Blank tile: choose a letter</h3>
            <div class="letter-grid">
              {LETTERS.map((l) => <button key={l} class="btn letter" onClick={() => chooseBlank(l)}>{l}</button>)}
            </div>
            <button class="btn" onClick={() => setBlankAt(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
