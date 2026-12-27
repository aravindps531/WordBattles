import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  CPU_DELAY_MS, describeLog, evaluate, isCpu, MAX_BUY_IN, MAX_CPUS, MAX_SEATS, MIN_BUY_IN, STALL_MS, streetName,
  type Card, type HandRecord, type Legal, type PokerView, type SeatView,
} from "../shared/poker";
import type { Api } from "./api";
import { HowToButton, HowToPanel, PokerHowTo, useHowTo } from "./HowTo";

const POLL_MS = 1500;
const SUIT: Record<string, [string, string]> = { s: ["\u2660\uFE0E", "spades"], h: ["\u2665\uFE0E", "hearts"], d: ["\u2666\uFE0E", "diamonds"], c: ["\u2663\uFE0E", "clubs"] };
const RANK: Record<string, string> = { T: "10", J: "Jack", Q: "Queen", K: "King", A: "Ace" };
const num = (n: number) => n.toLocaleString("en");
const signed = (n: number) => (n > 0 ? `+${num(n)}` : n < 0 ? `\u2212${num(-n)}` : "0");

export function CardFace({ c }: { c: Card | null }) {
  if (!c) return <span class="pcard back" aria-hidden="true" />;
  const [sym, name] = SUIT[c[1]];
  return (
    <span class={`pcard ${"hd".includes(c[1]) ? "red" : ""}`} role="img" aria-label={`${RANK[c[0]] ?? c[0]} of ${name}`}>
      <b>{c[0] === "T" ? "10" : c[0]}</b><i>{sym}</i>
    </span>
  );
}

/** Turns the shared cards over one at a time, so an all-in runs out in suspense instead of jumping to the result. */
function useBoard(view: PokerView | null): number {
  const [shown, setShown] = useState<{ no: number; n: number } | null>(null);
  const h = view?.hand;
  const total = h?.board.length ?? 0;
  useEffect(() => {
    if (!h) return;
    if (!shown) { setShown({ no: h.no, n: total }); return; } // just opened the page
    const n = shown.no === h.no ? shown.n : 0;
    if (n >= total) { if (shown.no !== h.no) setShown({ no: h.no, n }); return; }
    const t = setTimeout(() => setShown({ no: h.no, n: n + 1 }), n < 3 ? 220 : h.over ? 1300 : 300);
    return () => clearTimeout(t);
  }, [h?.no, total, shown]);
  return shown && h && shown.no === h.no ? Math.min(shown.n, total) : shown ? 0 : total;
}

export function PokerPage({ api, token, roomId }: { api: Api; token: string; roomId: string }) {
  const [view, setView] = useState<PokerView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<"chips" | "hands" | "topup" | null>(null);
  const [now, setNow] = useState(Date.now());
  const howTo = useHowTo("poker");
  const version = useRef<number | undefined>(undefined);
  const since = useRef(0); // when the player to act got the turn, on this device's clock
  const dealTime = useRef<number | null>(null); // when the next hand deals itself, on this device's clock
  const title = useRef("Poker");

  const apply = useCallback((v: PokerView) => {
    if (version.current !== undefined && v.version < version.current) return; // an older reply arrived late
    version.current = v.version;
    since.current = Date.now() - (v.hand?.waited ?? 0);
    dealTime.current = v.dealIn === null ? null : Date.now() + v.dealIn;
    title.current = (v as { roomTitle?: string }).roomTitle ?? title.current;
    document.title = v.legal ? "Your turn \u2013 Poker" : title.current;
    setView(v);
  }, []);
  const refresh = useCallback(async () => {
    try {
      const r = await api.poker(roomId, version.current);
      setError(null);
      if (!("unchanged" in r)) apply(r);
    } catch (e) { setError((e as Error).message); }
  }, [api, roomId, apply]);
  useEffect(() => {
    refresh();
    const tick = () => { setNow(Date.now()); if (document.visibilityState === "visible") refresh(); };
    const t = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, [refresh]);

  // A computer player moves when asked, so look again as soon as it has had its moment to think.
  const cpuTurn = !!view?.hand?.toAct && isCpu(view.hand.toAct);
  useEffect(() => {
    if (!cpuTurn) return;
    const t = setTimeout(refresh, Math.max(100, CPU_DELAY_MS + 80 - (Date.now() - since.current)));
    return () => clearTimeout(t);
  }, [cpuTurn, view?.version, refresh]);

  // Between hands, count down and ask for the new hand the moment it's due.
  const dealing = view?.dealIn != null;
  useEffect(() => {
    if (!dealing) return;
    const tick = setInterval(() => setNow(Date.now()), 500);
    const t = setTimeout(refresh, Math.max(100, dealTime.current! - Date.now() + 80));
    return () => { clearInterval(tick); clearTimeout(t); };
  }, [dealing, view?.version, refresh]);

  const act = async (action: string, extra: Parameters<Api["pokerDo"]>[2] = {}) => {
    if (busy) return false;
    setBusy(true); setMsg(null);
    try { apply(await api.pokerDo(roomId, action, extra)); return true; }
    catch (e) { setMsg((e as Error).message); await refresh(); return false; }
    finally { setBusy(false); }
  };

  const boardShown = useBoard(view);
  const myTurn = !!view?.legal;
  useEffect(() => { if (myTurn) try { navigator.vibrate?.(120); } catch { /* ignore */ } }, [myTurn, view?.hand?.seq]);

  if (!view) return <div class="page"><p class={error ? "error-box" : "muted center"}>{error ?? "Loading the table..."}</p><a href={`/p/${token}`}>&larr; Games</a></div>;

  const h = view.hand;
  const mine = view.seats.find((s) => s.id === view.me);
  const settled = !!h?.over && boardShown === h.board.length; // the result is held back until every card is out
  const live = !!h && !settled;
  const board = h?.board.slice(0, boardShown) ?? [];
  const actor = h?.toAct ? h.names[h.toAct] : null;
  const stalled = !!actor && now - since.current > STALL_MS;
  const cpus = view.seats.filter((s) => isCpu(s.id));
  const have = h?.myCards && !h.iFolded ? evaluate([...h.myCards, ...board]).name : null;

  // Everyone sits evenly round the table, with you at the bottom.
  const from = mine ? view.seats.indexOf(mine) : 0;
  const around = [...view.seats.slice(from), ...view.seats.slice(0, from)];

  const status = !h ? null
    : settled ? h.wins.map((w) => `${w.id === view.me ? "You win" : `${w.name} wins`} ${num(w.amount)}${w.hand ? ` with ${w.hand.charAt(0).toLowerCase()}${w.hand.slice(1)}` : ""}.`).join(" ")
    : h.over ? "All in. Dealing the rest of the cards..."
    : myTurn ? (view.legal!.call ? `Your turn. ${num(view.legal!.call)} to call, so you can't check.` : "Your turn. You can check or bet.")
    : cpuTurn ? `${actor} is thinking...` : `Waiting for ${actor}.`;

  return (
    <div class="poker">
      <header class="game-top">
        <a class="back" href={`/p/${token}`} aria-label="All games">&larr; Games</a>
        <span class="top-right">
          <button class="btn" onClick={() => setPanel("chips")}>Leaders</button>
          <button class="btn" onClick={() => setPanel("hands")}>Past hands</button>
          <HowToButton onClick={howTo.show} />
        </span>
      </header>

      {howTo.open && <HowToPanel k="poker" title="Poker" onClose={howTo.close}><PokerHowTo /></HowToPanel>}
      {panel === "chips" && <Leaders view={view} onClose={() => setPanel(null)} />}
      {panel === "hands" && <History api={api} roomId={roomId} me={view.me} onClose={() => setPanel(null)} />}
      {panel === "topup" && mine && (
        <TopUp seat={mine} balance={view.account.balance} live={live && mine.dealt} onClose={() => setPanel(null)}
          onAdd={async (amount) => { if (await act("top-up", { amount })) setPanel(null); }} />
      )}

      <div class="felt-wrap">
        <div class="felt">
          <div class="felt-mid">
            {h ? (
              <>
                <p class="pot">Pot <b>{num(h.pot)}</b></p>
                <div class="board-cards">{[0, 1, 2, 3, 4].map((i) => (board[i] ? <CardFace key={`${h.no}-${i}`} c={board[i]} /> : <span key={i} class="pcard slot" />))}</div>
                <p class="side-pots">{h.pots.length > 1 && live ? h.pots.map((p, i) => `${i ? `Side ${i}` : "Main"}: ${num(p.amount)}`).join("  \u00b7  ") : around.length ? `Hand ${h.no}` : "No one is sitting."}</p>
              </>
            ) : <><p class="pot">Blinds 5 and 10</p>{around.length === 0 && <p>No one is sitting yet.</p>}</>}
          </div>
          {around.map((s, k) => {
            const a = Math.PI / 2 + (k / Math.max(around.length, 1)) * 2 * Math.PI;
            return (
              <PlayerBox key={s.id} s={s} me={s.id === view.me} live={live} settled={settled} dealer={h?.button === s.seat} turn={h?.toAct === s.id}
                style={{ left: `${50 + 39 * Math.cos(a)}%`, top: `${53 + 37 * Math.sin(a)}%` }} />
            );
          })}
        </div>
      </div>

      <div class="poker-side">
        {status && <p class={`poker-status ${myTurn ? "mine" : settled ? "won" : ""}`} aria-live="polite">{status}</p>}
        {(msg || error) && <p class="msg error">{msg ?? error}</p>}

        {h?.myCards && (
          <div class={`my-hand ${h.iFolded ? "folded" : ""}`}>
            {h.myCards.map((c) => <CardFace key={h.no + c} c={c} />)}
            <span>{h.iFolded ? "You folded." : <><span class="muted small">You have</span><br /><b>{have}</b></>}</span>
          </div>
        )}

        {view.legal && mine && <Actions key={h!.seq} l={view.legal} bet={mine.bet} busy={busy} onAct={(a, to) => act(a, { to, seq: h!.seq })} />}

        {live && actor && !myTurn && mine && !cpuTurn && (
          <div class="row">
            <button class="btn" disabled={busy} onClick={async () => { if (await act("nudge")) setMsg(`${actor} has been nudged.`); }}>Nudge {actor}</button>
            {stalled && <button class="btn" disabled={busy} onClick={() => act("act-for", { seq: h!.seq })}>Play on without {actor}</button>}
          </div>
        )}

        {mine && !live && (
          <div class="between">
            {settled && h!.myCards && !h!.iShowed && <button class="btn" disabled={busy} onClick={() => act("show")}>Show my cards</button>}
            {view.ready >= 2
              ? <button class="btn primary" disabled={busy} onClick={() => act("deal", { afterHand: view.handNo })}>Deal now{dealTime.current !== null && ` (${Math.max(0, Math.ceil((dealTime.current - now) / 1000))})`}</button>
              : <p class="muted">Two players with chips are needed to deal.</p>}
          </div>
        )}

        {mine ? (
          <div class="seat-actions">
            {mine.stack + mine.topUp < MAX_BUY_IN && <button class="btn" onClick={() => setPanel("topup")}>{mine.stack === 0 && !live ? "Buy more chips" : "Top up"}</button>}
            {mine.sitOut
              ? <button class="btn primary" disabled={busy} onClick={() => act("stay")}>I'm back</button>
              : <button class="btn" disabled={busy} onClick={() => act("sit-out")}>Sit out</button>}
            {mine.leaving
              ? <button class="btn primary" disabled={busy} onClick={() => act("stay")}>Stay after all</button>
              : <button class="btn" disabled={busy} onClick={() => act("leave")}>{live && mine.dealt ? "Leave after this hand" : "Leave table"}</button>}
          </div>
        ) : view.account.canReset ? (
          <div class="card">
            <p>You're out of chips. Start again with a fresh million? It will show on the leaderboard.</p>
            <button class="btn primary wide" disabled={busy} onClick={() => act("reset")}>Give me a million</button>
          </div>
        ) : <SitDown balance={view.account.balance} full={view.seats.length >= MAX_SEATS} waiting={live} busy={busy} onSit={(amount) => act("sit", { amount })} />}

        {mine && (mine.sitOut || mine.leaving || mine.topUp > 0) && (
          <p class="muted small">
            {mine.leaving ? "You'll get up when this hand ends. You're still in it until then."
              : mine.sitOut ? `You're sitting out${live && mine.dealt ? " from the next hand" : ""}.`
              : `${num(mine.topUp)} more chips arrive when this hand ends.`}
          </p>
        )}
        {mine && (
          <div class="cpu-row">
            {cpus.length < MAX_CPUS && view.seats.length < MAX_SEATS && (
              <button class="btn" disabled={busy} onClick={() => act("add-cpu")}>Add a computer player</button>
            )}
            {cpus.map((s) => (
              <button key={s.id} class="btn" disabled={busy || s.leaving} onClick={() => act("remove-cpu", { id: s.id })}>
                {s.leaving ? `${s.name} leaves after this hand` : `Remove ${s.name}`}
              </button>
            ))}
          </div>
        )}
        {mine && !live && view.seats.length < MAX_SEATS && (
          <button class="link-btn small" disabled={busy} onClick={async () => { if (await act("invite")) setMsg("Everyone else in the room has been called."); }}>Call the others to the table</button>
        )}
      </div>
    </div>
  );
}

function PlayerBox({ s, me, live, settled, dealer, turn, style }: {
  s: SeatView; me: boolean; live: boolean; settled: boolean; dealer: boolean; turn: boolean; style: { left: string; top: string };
}) {
  const inIt = s.dealt && !s.folded;
  const won = settled ? s.won : 0;
  const cards = settled ? s.cards : null; // nothing is turned over until the board is complete
  const note = won ? `+${num(won)}` : s.leaving && !live ? "Leaving" : live && s.dealt ? s.last : s.sitOut ? "Sitting out" : s.stack === 0 ? "Out of chips" : live ? "Next hand" : "";
  return (
    <div class={`pbox ${turn ? "turn" : ""} ${won ? "won" : ""} ${live && !inIt ? "dim" : ""}`} style={style}>
      {!me && inIt && (live || cards) && <span class="pbox-cards"><CardFace c={cards?.[0] ?? null} /><CardFace c={cards?.[1] ?? null} /></span>}
      <span class="pbox-in">
        <span class="pbox-name">{me ? "You" : s.name}{isCpu(s.id) && <span class="cpu-tag">CPU</span>}</span>
        {dealer && <i class="dealer" title="Dealer">D</i>}
        <b>{num(s.stack - (live ? s.won : 0))}</b>
      </span>
      {note && <span class="pbox-note">{note}</span>}
      {live && s.bet > 0 && <span class="bet">{num(s.bet)}</span>}
    </div>
  );
}

function Actions({ l, bet, busy, onAct }: { l: Legal; bet: number; busy: boolean; onAct: (a: string, to?: number) => void }) {
  const [text, setText] = useState(String(l.minTo));
  const clamp = (n: number) => Math.max(l.minTo, Math.min(l.maxTo, Math.round(n)));
  const facing = bet + l.call;
  const to = /^\d+$/.test(text) ? Number(text) : NaN;
  const wrong = Number.isNaN(to) ? "Enter an amount." : to < l.minTo ? `The smallest ${facing ? "raise is to" : "bet is"} ${num(l.minTo)}.` : to > l.maxTo ? `You have ${num(l.maxTo)}.` : null;
  const pot = (f: number) => clamp(facing + f * (l.pot + l.call));
  const step = (d: number) => setText(String(clamp((Number.isNaN(to) ? l.minTo : to) + d)));
  return (
    <div class="act">
      <div class="poker-actions">
        {l.call > 0 && <button class="btn" disabled={busy} onClick={() => onAct("fold")}>Fold</button>}
        <button class={`btn ${l.call ? "" : "primary"}`} disabled={busy || l.call > 0} onClick={() => onAct("check")}>Check</button>
        {l.call > 0 && <button class="btn primary" disabled={busy} onClick={() => onAct("call")}>Call {num(l.call)}</button>}
      </div>
      {l.canRaise && (
        <form class="bet-form" onSubmit={(e) => { e.preventDefault(); if (!wrong && !busy) onAct("raise", to); }}>
          <div class="bet-row">
            <button type="button" class="btn step" aria-label="Less" disabled={to <= l.minTo} onClick={() => step(-10)}>&minus;</button>
            <input type="text" inputMode="numeric" pattern="[0-9]*" autocomplete="off" aria-label={facing ? "Raise to" : "Bet amount"} value={text}
              onFocus={(e) => (e.target as HTMLInputElement).select()} onInput={(e) => setText((e.target as HTMLInputElement).value.replace(/[^\d]/g, ""))} />
            <button type="button" class="btn step" aria-label="More" disabled={to >= l.maxTo} onClick={() => step(10)}>+</button>
            <button class="btn raise" disabled={busy || !!wrong}>{to === l.maxTo ? "All in" : facing ? "Raise" : "Bet"}</button>
          </div>
          <div class="pick">
            {([["Half pot", pot(0.5)], ["Pot", pot(1)], ["All in", l.maxTo]] as const).map(([name, n]) => (
              <button type="button" key={name} class={`btn ${to === n ? "on" : ""}`} onClick={() => setText(String(n))}>{name} <span class="muted small">{num(n)}</span></button>
            ))}
          </div>
          {wrong ? <p class="small down">{wrong}</p> : facing > 0 && <p class="small muted">Raising to {num(to)} puts in {num(to - bet)} more.</p>}
        </form>
      )}
    </div>
  );
}

function SitDown({ balance, full, waiting, busy, onSit }: { balance: number; full: boolean; waiting: boolean; busy: boolean; onSit: (n: number) => void }) {
  const max = Math.min(MAX_BUY_IN, balance);
  const [n, setN] = useState(max);
  if (full) return <p class="muted">The table is full. You can watch until someone leaves.</p>;
  return (
    <div class="card sit">
      <p>Take <b>{num(n)}</b> chips to the table <span class="muted small">(you have {num(balance)})</span></p>
      <input type="range" aria-label="Chips to bring" min={MIN_BUY_IN} max={max} step={100} value={n} onInput={(e) => setN(Number((e.target as HTMLInputElement).value))} />
      <button class="btn primary wide" disabled={busy} onClick={() => onSit(n)}>Sit down</button>
      <p class="muted small">Once you're sitting, you can add computer players.</p>
      {waiting && <p class="muted small">You'll be dealt in when this hand is over.</p>}
    </div>
  );
}

function TopUp({ seat, balance, live, onAdd, onClose }: { seat: SeatView; balance: number; live: boolean; onAdd: (n: number) => void; onClose: () => void }) {
  const max = Math.min(MAX_BUY_IN - seat.stack, balance);
  const [n, setN] = useState(max);
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="modal" role="dialog" aria-label="Top up" onClick={(e) => e.stopPropagation()}>
        <h3>Top up</h3>
        <p>Add <b>{num(n)}</b> chips, for {num(seat.stack + n)} on the table.</p>
        <input type="range" aria-label="Chips to add" min={1} max={max} value={n} onInput={(e) => setN(Number((e.target as HTMLInputElement).value))} />
        {live && <p class="muted small">They arrive when this hand ends.</p>}
        <div class="actions two"><button class="btn" onClick={onClose}>Cancel</button><button class="btn primary" disabled={max < 1} onClick={() => onAdd(n)}>Add chips</button></div>
      </div>
    </div>
  );
}

function Leaders({ view, onClose }: { view: PokerView; onClose: () => void }) {
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="modal howto" role="dialog" aria-label="Leaderboard" onClick={(e) => e.stopPropagation()}>
        <h3>Leaderboard</h3>
        <div class="howto-body">
          {view.leaders.length === 0 ? <p class="muted">No one has played yet.</p> : (
            <table class="leaders">
              <thead><tr><th>Player</th><th>Won or lost</th><th>Chips</th><th>Hands</th></tr></thead>
              <tbody>{view.leaders.map((l) => (
                <tr key={l.id}>
                  <td>{l.id === view.me ? "You" : l.name}{isCpu(l.id) && <span class="cpu-tag">CPU</span>}{l.resets > 0 && <span class="muted small"> (reset {l.resets}×)</span>}</td>
                  <td class={l.profit > 0 ? "up" : l.profit < 0 ? "down" : ""}>{signed(l.profit)}</td><td>{num(l.total)}</td><td>{l.hands}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
        <button class="btn primary wide" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

function History({ api, roomId, me, onClose }: { api: Api; roomId: string; me: string; onClose: () => void }) {
  const [hands, setHands] = useState<HandRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.pokerHistory(roomId).then((r) => setHands(r.hands)).catch((e) => setError((e as Error).message)); }, [api, roomId]);
  return (
    <div class="modal-back" onClick={onClose}>
      <div class="modal howto" role="dialog" aria-label="Past hands" onClick={(e) => e.stopPropagation()}>
        <h3>Past hands</h3>
        <div class="howto-body past-hands">
          {error ? <p class="msg error">{error}</p> : !hands ? <p class="muted">Loading...</p> : hands.length === 0 ? <p class="muted">No hands played yet.</p> : hands.map((r) => {
            const nameOf = (id: string) => (id === me ? "You" : r.players.find((p) => p.id === id)?.name ?? "");
            const my = r.players.find((p) => p.id === me);
            const streets = [...new Set(r.log.map((e) => e.st))];
            return (
              <details key={r.no}>
                <summary>
                  <span>Hand {r.no}: {r.wins.map((w) => `${nameOf(w.id)} won ${num(w.amount)}`).join(", ")}</span>
                  {my && <b class={my.net > 0 ? "up" : my.net < 0 ? "down" : ""}>{signed(my.net)}</b>}
                </summary>
                {r.board.length > 0 && <div class="mini">{r.board.map((c) => <CardFace key={c} c={c} />)}</div>}
                <ul class="past-players">
                  {r.players.map((p) => (
                    <li key={p.id}>
                      <span class="mini">{(p.hole ?? [null, null]).map((c, i) => <CardFace key={i} c={c} />)}</span>
                      <span>{nameOf(p.id)}{p.button ? " (dealer)" : ""}<br /><span class="muted small">{p.folded ? "Folded" : r.wins.find((w) => w.id === p.id)?.hand ?? (p.hole && r.board.length === 5 ? evaluate([...p.hole, ...r.board]).name : p.hole ? "" : "Didn't show")}</span></span>
                      <b class={p.net > 0 ? "up" : p.net < 0 ? "down" : ""}>{signed(p.net)}</b>
                    </li>
                  ))}
                </ul>
                {streets.map((st) => (
                  <p key={st} class="small"><b>{streetName(st)}:</b> {r.log.filter((e) => e.st === st).map((e) => describeLog(e, r.players.find((p) => p.id === e.id)?.name ?? "")).join("; ")}.</p>
                ))}
              </details>
            );
          })}
        </div>
        <button class="btn primary wide" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
