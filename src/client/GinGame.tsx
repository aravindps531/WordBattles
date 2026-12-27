import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  bestMelds, bySuit, cardText, deadwood, describeDeal, describeLast, isCpu, KNOCK_MAX, other, sideId, TARGET,
  type Card, type DealResult, type GinView, type Seat, type Shown,
} from "../shared/gin";
import type { Api, ApiError } from "./api";
import { ChatPanel, useChat } from "./Chat";
import { GinHowTo, HowToButton, HowToPanel, useHowTo } from "./HowTo";
import { CardFace } from "./Poker";

const POLL_MS = 8000;
type Action = "pass" | "take" | "draw" | "discard" | "knock" | "resign";

export const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
export const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

/** Melds first, then the leftovers by suit. */
function tidy(hand: Card[]): Card[] {
  const m = bestMelds(hand);
  return [...m.melds.flat(), ...m.dead.sort(bySuit)];
}

/** The order someone has put their cards in, kept on this device for the length of a deal. */
export function useArrangement(key: string, hand: Card[] | null, tidy: (hand: Card[]) => Card[]) {
  const [order, setOrder] = useState<Card[]>([]);
  const loaded = useRef("");
  useEffect(() => {
    if (!hand) return;
    setOrder((now) => {
      let was = now;
      if (loaded.current !== key) {
        loaded.current = key;
        try { was = JSON.parse(read(key) ?? "[]"); } catch { was = []; }
      }
      const kept = was.filter((c) => hand.includes(c));
      const next = kept.length ? [...kept, ...hand.filter((c) => !kept.includes(c))] : tidy(hand); // new cards go on the end
      write(key, JSON.stringify(next));
      return next;
    });
  }, [key, hand?.join()]);
  const save = (next: Card[]) => { setOrder(next); write(key, JSON.stringify(next)); };
  // Until the effect above has run, never show cards from an earlier hand.
  const ready = !!hand && loaded.current === key && order.length === hand.length && order.every((c) => hand.includes(c));
  return { order: ready ? order : hand ? tidy(hand) : [], save };
}

/** Your cards. Tap to choose one; drag to rearrange. */
export function Hand({ cards, groups, selected, fresh, canPick, onPick, onArrange, face = (c) => <CardFace c={c} /> }: {
  cards: Card[]; groups: Map<Card, string>; face?: (c: Card) => JSX.Element; selected: Card | null; fresh: Card | null; canPick: boolean;
  onPick: (c: Card) => void; onArrange: (next: Card[]) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ c: Card; x: number; y: number; to: number } | null>(null);
  const start = useRef<{ c: Card; x: number; y: number; id: number; moved: boolean } | null>(null);
  const live = useRef({ cards, onPick, onArrange });
  live.current = { cards, onPick, onArrange };

  /** Where a card dropped at this point would go: before or after the nearest card. */
  const slotAt = (x: number, y: number) => {
    let best = 0, dist = Infinity;
    [...box.current!.children].forEach((el, i) => {
      const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const d = Math.hypot(x - cx, (y - cy) * 2);
      if (d < dist) { dist = d; best = x > cx ? i + 1 : i; }
    });
    return best;
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const s = start.current;
      if (!s || e.pointerId !== s.id) return;
      if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 8) return;
      s.moved = true;
      setDrag({ c: s.c, x: e.clientX, y: e.clientY, to: slotAt(e.clientX, e.clientY) });
    };
    const end = (e: PointerEvent) => {
      const s = start.current;
      if (!s || e.pointerId !== s.id) return;
      start.current = null;
      setDrag(null);
      if (!s.moved || e.type === "pointercancel") return; // a plain tap is handled by the button itself
      const now = live.current.cards, to = slotAt(e.clientX, e.clientY), from = now.indexOf(s.c);
      if (from < 0) return;
      const next = now.filter((c) => c !== s.c);
      next.splice(to > from ? to - 1 : to, 0, s.c);
      live.current.onArrange(next);
      suppress.current = true;
      setTimeout(() => { suppress.current = false; }, 50);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, []);
  const suppress = useRef(false); // the click that follows a drag isn't a choice

  return (
    <>
      <div class="gin-hand" ref={box} role="group" aria-label="Your cards">
        {cards.map((c, i) => (
          <button key={c} class={[
            "gin-card", groups.get(c) ?? "", selected === c ? "sel" : "", fresh === c ? "fresh" : "",
            drag?.c === c ? "lifted" : "", drag && drag.to === i ? "drop-before" : "", drag && drag.to === cards.length && i === cards.length - 1 ? "drop-after" : "",
          ].join(" ")} aria-pressed={selected === c} aria-disabled={!canPick}
            onPointerDown={(e) => { if (e.button === 0) start.current = { c, x: e.clientX, y: e.clientY, id: e.pointerId, moved: false }; }}
            onClick={() => { if (!suppress.current) onPick(c); }}>
            {face(c)}
            {fresh === c && <span class="new-tag">New</span>}
          </button>
        ))}
      </div>
      {drag && <div class="gin-ghost" style={{ left: `${drag.x}px`, top: `${drag.y}px` }}>{face(drag.c)}</div>}
    </>
  );
}

function ShownHand({ h, title }: { h: Shown; title: string }) {
  return (
    <div class="shown">
      <p><b>{title}</b> <span class="muted small">{h.points === 0 ? "nothing unmatched" : `${h.points} unmatched`}</span></p>
      <div class="shown-cards">
        {h.melds.map((m, i) => <span key={i} class="shown-group">{m.map((c) => <CardFace key={c} c={c} />)}</span>)}
        {h.laid.length > 0 && <span class="shown-group laid"><small>Laid off</small>{h.laid.map((c) => <CardFace key={c} c={c} />)}</span>}
        {h.dead.length > 0 && <span class="shown-group dead"><small>Unmatched</small>{h.dead.map((c) => <CardFace key={c} c={c} />)}</span>}
      </div>
    </div>
  );
}

function DealDetail({ r, names, first }: { r: DealResult; names: [string, string]; first: Seat }) {
  const order: Seat[] = [first, other(first)];
  return (
    <>
      {order.map((s) => <ShownHand key={s} h={r.hands[s]} title={s === r.knocker ? `${names[s]} (${r.kind === "gin" ? "gin" : "knocked"})` : names[s]} />)}
      {r.winner !== null && r.knocker !== null && (
        <p class="small">
          {Math.max(r.hands[0].points, r.hands[1].points)} &minus; {Math.min(r.hands[0].points, r.hands[1].points)}
          {r.bonus > 0 && ` + ${r.bonus} for ${r.kind === "gin" ? "gin" : "the undercut"}`} = <b>{r.points}</b> to {names[r.winner] === "You" ? "you" : names[r.winner]}
        </p>
      )}
    </>
  );
}

export function GinPage({ api, token, gameId }: { api: Api; token: string; gameId: string }) {
  const [view, setView] = useState<GinView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Card | null>(null);
  const [chatOpen, setChatOpen] = useState(() => new URLSearchParams(location.search).has("chat"));
  const seenKey = `swb-gin-seen-${gameId}`;
  const [seen, setSeen] = useState(() => Number(read(seenKey) ?? 0));
  const versionRef = useRef<number | undefined>(undefined);
  const howTo = useHowTo("gin");

  const applyView = useCallback((v: GinView) => {
    if (versionRef.current !== undefined && v.version < versionRef.current) return; // a slow refresh mustn't undo a newer move
    versionRef.current = v.version;
    const t = (v as { roomTitle?: string }).roomTitle;
    if (t) document.title = t;
    setView(v);
  }, []);
  const refresh = useCallback(async () => {
    try {
      const r = await api.gin(gameId, versionRef.current);
      setLoadError(null);
      if (!("unchanged" in r)) applyView(r);
    } catch (e) {
      if (versionRef.current === undefined) setLoadError((e as Error).message);
    }
  }, [api, gameId, applyView]);

  useEffect(() => {
    refresh();
    const vis = () => { if (document.visibilityState === "visible") refresh(); };
    const t = setInterval(vis, POLL_MS);
    const onMsg = (e: MessageEvent) => { if (e.data?.type === "refresh") refresh(); };
    document.addEventListener("visibilitychange", vis);
    navigator.serviceWorker?.addEventListener("message", onMsg);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
      navigator.serviceWorker?.removeEventListener("message", onMsg);
    };
  }, [refresh]);

  const watching = !!view?.spectator;
  const mine: Seat = view?.mySeat ?? 0, them = other(mine);
  const vsCpu = !!view && isCpu(view.players[them]);
  const meId = view && !watching ? sideId(view.players[mine]) : null;
  const chat = useChat(api, gameId, meId, chatOpen && !vsCpu);
  const deal = view?.deal ?? null;
  const hand = deal?.hand ?? null;
  const { order, save } = useArrangement(`swb-gin-hand-${gameId}-${deal?.no ?? 0}`, hand, tidy);
  const picking = !!view?.myTurn && deal?.step === "discard";
  const chosen = picking && selected && hand?.includes(selected) && selected !== deal!.took ? selected : null;

  // Groups and points are for the ten cards you'd be left with.
  const kept = useMemo(() => (hand ? hand.filter((c) => c !== chosen) : []), [hand?.join(), chosen]);
  const melded = useMemo(() => bestMelds(kept), [kept]);
  const groups = useMemo(() => new Map(melded.melds.flatMap((m, i) => m.map((c) => [c, `meld m${i}`] as const))), [melded]);
  const couldKnock = useMemo(
    () => picking && hand!.some((c) => c !== deal!.took && deadwood(hand!.filter((x) => x !== c)) <= KNOCK_MAX), [picking, hand?.join()]);

  const send = async (action: Action, card?: Card) => {
    if (!view || busy) return;
    setBusy(true);
    setError(null);
    try {
      applyView(await api.ginAction(view.id, view.version, action, card));
      setSelected(null);
    } catch (e) {
      const err = e as ApiError;
      setError(err.message);
      if (err.status === 409) await refresh();
    }
    setBusy(false);
  };

  if (loadError) {
    return (
      <div class="page">
        <a class="back" href={`/p/${token}`}>&larr; All games</a>
        <p class="error-box">{loadError}</p>
      </div>
    );
  }
  if (!view) return <div class="page"><p class="muted center">Loading game...</p></div>;

  const real: [string, string] = [view.players[0].name, view.players[1].name];
  const names = real.map((n, i) => (!watching && i === mine ? "You" : n)) as [string, string];
  const theirName = real[them];
  const up = deal?.discards[deal.discards.length - 1] ?? null;
  const last = view.results[view.results.length - 1];
  const showResult = !watching && !!last && view.results.length > seen;
  const canTake = view.myTurn && deal!.step !== "discard" && !deal!.mustDraw;
  const canDraw = view.myTurn && deal!.step === "draw";
  const said = deal ? describeLast(deal.log, names) ?? (last ? null : `${names[deal.dealer]} dealt.`) : null;
  const dismiss = () => { setSeen(view.results.length); write(seenKey, String(view.results.length)); };

  const banner = view.phase === "finished" ? (() => {
    const w = view.result!.winner, won = !watching && w === mine;
    return (
      <div class={`banner done ${won ? "won" : ""}`}>
        <strong>{won ? "You won!" : `${real[w]} won.`}</strong>
        <span class="sub">{view.result!.reason === "resigned" ? `${names[other(w)]} resigned.` : `${view.scores[w]} to ${view.scores[other(w)]}.`}</span>
      </div>
    );
  })() : watching ? (
    <div class="banner watching"><strong>{real[0]} vs {real[1]}</strong><span class="sub">{real[deal!.turn]}'s turn. Hands stay hidden until the deal ends.</span></div>
  ) : view.myTurn ? (
    <div class="banner mine" aria-live="polite">
      <strong>Your turn!</strong>
      <span class="sub">{deal!.step === "first" ? `Take the ${cardText(up!)}, or pass.`
        : deal!.mustDraw ? "You both passed, so draw from the deck."
        : deal!.step === "draw" ? `Draw from the deck, or take the ${cardText(up!)}.`
        : couldKnock ? "Choose a card to discard. You can knock!" : "Choose a card to discard."}</span>
    </div>
  ) : (
    <div class="banner waiting" aria-live="polite"><strong>{theirName}'s turn.</strong><span class="sub">You can still arrange your cards.</span></div>
  );

  return (
    <div class={`gin ${deal ? "" : "over"}`}>
      <header class="game-top">
        <a class="back" href={`/p/${token}`} aria-label="All games">&larr; Games</a>
        <span class="top-right">
          <span class="muted small">Gin Rummy</span>
          {watching && <span class="watch-tag">Watching</span>}
          <HowToButton onClick={howTo.show} label="Rules" />
          {!vsCpu && !watching && (
            <button class="btn chat-btn" onClick={() => setChatOpen(true)} aria-label={chat.unread ? `Chat, ${chat.unread} unread` : "Chat"}>
              Chat{chat.unread > 0 && <span class="badge">{chat.unread}</span>}
            </button>
          )}
        </span>
      </header>
      {howTo.open && <HowToPanel k="gin" title="Gin Rummy" onClose={howTo.close}><GinHowTo /></HowToPanel>}
      {chatOpen && !vsCpu && (
        <ChatPanel messages={chat.messages} meId={meId} onSend={chat.send} onClose={() => {
          setChatOpen(false);
          if (location.search) history.replaceState(null, "", location.pathname);
        }} />
      )}
      {showResult && !howTo.open && (
        <div class="modal-back">
          <div class="modal gin-result" role="dialog" aria-label="How the deal ended">
            <h3>{describeDeal(last, names)}</h3>
            <div class="howto-body"><DealDetail r={last} names={names} first={mine} /></div>
            <p class="gin-total">You <b>{last.scores[mine]}</b> &middot; {theirName} <b>{last.scores[them]}</b> <span class="muted small">first to {TARGET}</span></p>
            <button class="btn primary wide" onClick={dismiss}>{view.phase === "finished" ? "See the final result" : "Next hand"}</button>
          </div>
        </div>
      )}

      <div class="gin-info">
        {banner}
        <div class="gin-scores">
          {([mine, them] as Seat[]).map((s) => (
            <div key={s} class={deal?.turn === s ? "turn" : ""}>
              <span>{names[s]}</span><b>{view.scores[s]}</b>
              <i style={{ width: `${Math.min(100, (view.scores[s] / TARGET) * 100)}%` }} />
            </div>
          ))}
        </div>
      </div>

      {deal && (
        <div class="gin-play">
          <div class="gin-felt">
            <div class="gin-them">
              <span class="gin-backs" aria-label={`${theirName} holds ${deal.counts[them]} cards`}>
                {Array.from({ length: deal.counts[them] - deal.known[them].length }, (_, i) => <CardFace key={i} c={null} />)}
                {deal.known[them].map((c) => <CardFace key={c} c={c} />)}
              </span>
              <span class="gin-felt-name">{theirName}{deal.known[them].length > 0 && <small> (face up: picked from the pile)</small>}</span>
            </div>
            <div class="gin-piles">
              <button class={`pile ${canDraw ? "can" : ""}`} disabled={!canDraw || busy} onClick={() => send("draw")} aria-label={`Draw from the deck, ${deal.stock} cards left`}>
                <CardFace c={null} /><span>{canDraw ? "Draw" : "Deck"} ({deal.stock})</span>
              </button>
              <button class={`pile ${canTake ? "can" : ""}`} disabled={!canTake || busy} onClick={() => send("take")} aria-label={up ? `Take the ${cardText(up)}` : "Discard pile, empty"}>
                {up ? <CardFace key={up} c={up} /> : <span class="pcard slot" />}<span>{canTake ? "Take" : "Discards"}</span>
              </button>
            </div>
            {watching ? (
              <div class="gin-them">
                <span class="gin-backs">
                  {Array.from({ length: deal.counts[0] - deal.known[0].length }, (_, i) => <CardFace key={i} c={null} />)}
                  {deal.known[0].map((c) => <CardFace key={c} c={c} />)}
                </span>
                <span class="gin-felt-name">{real[0]}</span>
              </div>
            ) : said && <p class="gin-said" aria-live="polite">{said}</p>}
          </div>

          {hand && (
            <>
              <div class="gin-handbar">
                <span>
                  {chosen ? <>Without the {cardText(chosen)}: </> : "Unmatched: "}<b class={melded.points <= KNOCK_MAX ? "low" : ""}>{melded.points}</b>
                </span>
                <button class="btn" onClick={() => save(tidy(hand))}>Sort</button>
              </div>
              <Hand cards={order} groups={groups} selected={chosen} fresh={deal.drew} canPick={picking} onArrange={save}
                onPick={(c) => {
                  if (!picking) return;
                  setError(c === deal.took ? "You just picked that card up, so you can't put it straight back." : null);
                  setSelected(c === selected || c === deal.took ? null : c);
                }} />
            </>
          )}
          {error && <p class="msg error" role="alert">{error}</p>}
          {view.myTurn && deal.step === "discard" && (
            <div class="gin-actions">
              <button class={`btn ${chosen && melded.points > KNOCK_MAX ? "primary" : ""}`} disabled={!chosen || busy} onClick={() => send("discard", chosen!)}>
                {chosen ? `Discard ${cardText(chosen)}` : "Discard"}
              </button>
              <button class="btn knock" disabled={!chosen || busy || melded.points > KNOCK_MAX} onClick={() => send("knock", chosen!)}>
                {chosen && melded.points === 0 ? "Gin!" : chosen && melded.points <= KNOCK_MAX ? `Knock with ${melded.points}` : `Knock (${KNOCK_MAX} or less)`}
              </button>
            </div>
          )}
          {view.myTurn && deal.step !== "discard" && (
            <div class="gin-actions">
              {deal.step === "first" ? <button class="btn" disabled={busy} onClick={() => send("pass")}>Pass</button>
                : <button class="btn" disabled={busy} onClick={() => send("draw")}>Draw from deck</button>}
              {!deal.mustDraw && <button class="btn primary" disabled={busy} onClick={() => send("take")}>Take {cardText(up!)}</button>}
            </div>
          )}
        </div>
      )}

      <div class="gin-more">
        {deal && deal.discards.length > 0 && (
          <details class="history">
            <summary>Discards this deal ({deal.discards.length})</summary>
            <p class="gin-gone">{[...deal.discards].reverse().map((c) => <CardFace key={c} c={c} />)}</p>
          </details>
        )}
        {view.results.length > 0 && (
          <details class="history past-hands" open={watching || view.phase === "finished"}>
            <summary>Finished deals ({view.results.length})</summary>
            {[...view.results].reverse().map((r, i) => (
              <details key={r.no} open={i === 0 && view.phase === "finished"}>
                <summary>{r.no}. {describeDeal(r, names)} <b>{r.scores[mine]}&ndash;{r.scores[them]}</b></summary>
                <DealDetail r={r} names={names} first={mine} />
              </details>
            ))}
          </details>
        )}
        {view.phase !== "finished" && !watching && (
          <p class="leave"><button class="link-btn" onClick={() => { if (confirm("Resign this game? Your opponent wins.")) send("resign"); }}>Resign</button></p>
        )}
      </div>
    </div>
  );
}
