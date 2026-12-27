import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  arrange, cardText, describeDeal, describeEnd, describeLast, FIRST_DROP, isCpu, isPrinted, rankText, sideId, tidy,
  type Card, type DealResult, type RummyView,
} from "../shared/rummy";
import type { Api, ApiError } from "./api";
import { ChatPanel, useChat } from "./Chat";
import { Hand, read, useArrangement, write } from "./GinGame";
import { HowToButton, HowToPanel, useHowTo } from "./HowTo";
import { CardFace } from "./Poker";
import { RummyFace } from "./RummyCard";
import { RummyRules } from "./RummyRules";

const POLL_MS = 8000;
type Action = "take" | "draw" | "discard" | "declare" | "drop" | "leave";
const KIND = { pure: "Pure sequence", seq: "Sequence", set: "Set" };

/** Everyone's cards once a deal is over, winner first. */
function DealDetail({ r, names }: { r: DealResult; names: string[] }) {
  const order = names.map((_, s) => s).filter((s) => r.hands[s].how !== "left").sort((a, b) => Number(b === r.winner) - Number(a === r.winner) || r.hands[a].points - r.hands[b].points);
  return (
    <>
      {order.map((s) => {
        const h = r.hands[s];
        return (
          <div key={s} class="shown">
            <p><b>{names[s]}</b> <span class={h.how === "won" ? "up" : "muted"}>{h.how === "won" ? "won, 0 points" : h.how === "dropped" ? `dropped, ${h.points} points` : `${h.points} points`}</span></p>
            <div class="shown-cards">
              {h.melds.map((m, i) => <span key={i} class={`shown-group ${m.counts ? "" : "dead"}`}><small>{KIND[m.kind]}{m.counts ? "" : ", not counted"}</small>{m.cards.map((c) => <RummyFace key={c} c={c} wild={r.wild} />)}</span>)}
              {h.dead.length > 0 && <span class="shown-group dead"><small>Not grouped</small>{h.dead.map((c) => <RummyFace key={c} c={c} wild={r.wild} />)}</span>}
            </div>
          </div>
        );
      })}
    </>
  );
}

export function RummyPage({ api, token, gameId }: { api: Api; token: string; gameId: string }) {
  const [view, setView] = useState<RummyView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Card | null>(null);
  const [chatOpen, setChatOpen] = useState(() => new URLSearchParams(location.search).has("chat"));
  const seenKey = `swb-rummy-seen-${gameId}`;
  const [seen, setSeen] = useState(() => Number(read(seenKey) ?? 0));
  const versionRef = useRef<number | undefined>(undefined);
  const howTo = useHowTo("rummy");

  const applyView = useCallback((v: RummyView) => {
    if (versionRef.current !== undefined && v.version < versionRef.current) return;
    versionRef.current = v.version;
    const t = (v as { roomTitle?: string }).roomTitle;
    if (t) document.title = t;
    setView(v);
  }, []);
  const refresh = useCallback(async () => {
    try {
      const r = await api.rummy(gameId, versionRef.current);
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
  const mine = view?.mySeat ?? 0;
  const deal = view?.deal ?? null;
  // Computers with more turns to play carry on when the page asks.
  const cpuTurn = !!view && !!deal && isCpu(view.players[deal.turn]);
  useEffect(() => {
    if (!cpuTurn) return;
    const t = setTimeout(refresh, 900);
    return () => clearTimeout(t);
  }, [cpuTurn, view?.version]);

  const people = view ? view.players.filter((p) => !isCpu(p)).length : 0;
  const meId = view && !watching ? sideId(view.players[mine]) : null;
  const canChat = people > 1 && !watching;
  const chat = useChat(api, gameId, meId, chatOpen && canChat);
  const dropped = !watching && !!deal && deal.dropped[mine] >= 0;
  const wild = deal?.wild ?? "A";
  const hand = dropped || !deal?.hand?.length ? null : deal.hand;
  const { order, save } = useArrangement(`swb-rummy-hand-${gameId}-${deal?.no ?? 0}`, hand, (h) => tidy(h, wild));
  const picking = !!view?.myTurn && deal?.step === "discard";
  const chosen = picking && selected && hand?.includes(selected) && selected !== deal!.took ? selected : null;

  const key = hand?.join();
  const kept = useMemo(() => (hand ? hand.filter((c) => c !== chosen) : []), [key, chosen]);
  const sorted = useMemo(() => arrange(kept, wild), [kept, wild]);
  const groups = useMemo(() => new Map(sorted.melds.flatMap((m, i) => m.cards.map((c) => [c, `meld m${i % 4} ${m.counts ? "" : "pend"}`] as const))), [sorted]);
  const finisher = useMemo(
    () => (picking ? hand!.find((c) => c !== deal!.took && arrange(hand!.filter((x) => x !== c), wild).valid) ?? null : null), [picking, key, wild]);

  const send = async (action: Action, card?: Card) => {
    if (!view || busy) return;
    setBusy(true);
    setError(null);
    try {
      applyView(await api.rummyAction(view.id, view.version, action, card));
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

  const names = view.players.map((p, s) => (!watching && s === mine ? "You" : p.name));
  const last = view.results[view.results.length - 1];
  const showResult = !watching && !view.out[mine] && !!last && view.results.length > seen;
  const up = deal?.open[deal.open.length - 1] ?? null;
  const canDraw = view.myTurn && deal!.step === "draw", canTake = canDraw && deal!.canTake;
  const said = deal ? describeLast(deal.log, names) ?? `${names[deal.dealer]} dealt.` : null;
  const dismiss = () => { setSeen(view.results.length); write(seenKey, String(view.results.length)); };
  const iWon = !watching && !!view.winners?.includes(mine);
  const seats = view.players.map((_, i) => (mine + i) % view.players.length); // you first, then in playing order

  const banner = view.phase === "finished" ? (
    <div class={`banner done ${iWon ? "won" : ""}`}>
      <strong>{iWon ? (view.winners!.length > 1 ? "You tied for the win!" : "You won!") : "Game over."}</strong><span class="sub">{describeEnd(view)}</span>
    </div>
  ) : watching ? (
    <div class="banner watching"><strong>{names[deal!.turn]}'s turn</strong><span class="sub">Hands stay hidden until the deal ends.</span></div>
  ) : view.out[mine] ? (
    <div class="banner waiting"><strong>You left this game.</strong><span class="sub">{names[deal!.turn]}'s turn.</span></div>
  ) : view.myTurn ? (
    <div class="banner mine" aria-live="polite">
      <strong>Your turn!</strong>
      <span class="sub">{deal!.step === "draw" ? (canTake ? `Draw from the deck, or take the ${cardText(up!)}.` : "Draw from the deck. A joker can't be taken from the open pile.")
        : finisher ? `You can declare! Discard the ${cardText(finisher)}.` : "Choose a card to discard."}</span>
    </div>
  ) : (
    <div class="banner waiting" aria-live="polite">
      <strong>{names[deal!.turn]}'s turn.</strong><span class="sub">{dropped ? `You dropped out of this deal (${deal!.dropped[mine]} points).` : "You can still arrange your cards."}</span>
    </div>
  );

  return (
    <div class={`gin rummy ${deal ? "" : "over"}`}>
      <header class="game-top">
        <a class="back" href={`/p/${token}`} aria-label="All games">&larr; Games</a>
        <span class="top-right">
          <span class="muted small">{deal ? `Deal ${deal.no} of ${view.deals}` : "Indian Rummy"}</span>
          {watching && <span class="watch-tag">Watching</span>}
          <HowToButton onClick={howTo.show} label="Rules" />
          {canChat && (
            <button class="btn chat-btn" onClick={() => setChatOpen(true)} aria-label={chat.unread ? `Chat, ${chat.unread} unread` : "Chat"}>
              Chat{chat.unread > 0 && <span class="badge">{chat.unread}</span>}
            </button>
          )}
        </span>
      </header>
      {howTo.open && <HowToPanel k="rummy" title="Indian Rummy" onClose={howTo.close}><RummyRules /></HowToPanel>}
      {chatOpen && canChat && (
        <ChatPanel messages={chat.messages} meId={meId} onSend={chat.send} onClose={() => {
          setChatOpen(false);
          if (location.search) history.replaceState(null, "", location.pathname);
        }} />
      )}
      {showResult && !howTo.open && (
        <div class="modal-back">
          <div class="modal howto gin-result" role="dialog" aria-label="How the deal ended">
            <h3>{describeDeal(last, names)}</h3>
            <div class="howto-body"><DealDetail r={last} names={names} /></div>
            <p class="gin-total">{names.map((n, s) => <span key={s}>{s > 0 && " \u00b7 "}{n} <b>{last.scores[s]}</b></span>)} <span class="muted small">lowest wins</span></p>
            <button class="btn primary wide" onClick={dismiss}>{view.phase === "finished" ? "See the final result" : "Next hand"}</button>
          </div>
        </div>
      )}

      <div class="gin-info">
        {banner}
        <div class="rummy-seats">
          {seats.map((s) => (
            <div key={s} class={[deal?.turn === s ? "turn" : "", view.out[s] || (deal && deal.dropped[s] >= 0) ? "dim" : "", view.winners?.includes(s) ? "won" : ""].join(" ")}>
              <span class="seat-name">{names[s]} {deal?.dealer === s && <span class="dealer" title="Dealer">D</span>}</span>
              <b>{view.scores[s]}</b>
              <small>{view.out[s] ? "Left the game" : !deal ? "" : deal.dropped[s] >= 0 ? `Dropped (${deal.dropped[s]})` : `${isCpu(view.players[s]) ? "Computer, " : ""}${deal.counts[s]} cards`}</small>
              {deal && deal.known[s].length > 0 && (s !== mine || watching) && <span class="seat-known">{deal.known[s].map((c) => <RummyFace key={c} c={c} wild={wild} />)}</span>}
            </div>
          ))}
        </div>
      </div>

      {deal && (
        <div class="gin-play">
          <div class="gin-felt">
            <div class="gin-piles">
              <span class="pile"><RummyFace c={deal.joker} wild={wild} /><span>{isPrinted(deal.joker) ? "Aces" : `${rankText(wild)}s`} are wild</span></span>
              <button class={`pile ${canDraw ? "can" : ""}`} disabled={!canDraw || busy} onClick={() => send("draw")} aria-label={`Draw from the deck, ${deal.stock} cards left`}>
                <CardFace c={null} /><span>{canDraw ? "Draw" : "Deck"} ({deal.stock})</span>
              </button>
              <button class={`pile ${canTake ? "can" : ""}`} disabled={!canTake || busy} onClick={() => send("take")} aria-label={up ? `Take the ${cardText(up)}` : "Open pile, empty"}>
                {up ? <RummyFace key={up} c={up} wild={wild} /> : <span class="pcard slot" />}<span>{canTake ? "Take" : "Open pile"}</span>
              </button>
            </div>
            <p class="gin-said" aria-live="polite">{said}</p>
          </div>

          {hand && (
            <>
              <div class="gin-handbar">
                <span class="checks">
                  <span class={sorted.pure ? "yes" : "no"}>{sorted.pure ? "\u2713" : "\u2717"} Pure sequence</span>
                  <span class={sorted.second ? "yes" : "no"}>{sorted.second ? "\u2713" : "\u2717"} 2nd sequence</span>
                  <span>{chosen ? `Without ${cardText(chosen)}: ` : "Points: "}<b class={sorted.points === 0 ? "low" : ""}>{sorted.points}</b></span>
                </span>
                <button class="btn" onClick={() => save(tidy(hand, wild))}>Sort</button>
              </div>
              <Hand cards={order} groups={groups} selected={chosen} fresh={deal.drew} canPick={picking} onArrange={save} face={(c) => <RummyFace c={c} wild={wild} />}
                onPick={(c) => {
                  if (!picking) return;
                  setError(c === deal.took ? "You just picked that card up, so you can't put it straight back." : null);
                  setSelected(c === selected || c === deal.took ? null : c);
                }} />
            </>
          )}
          {error && <p class="msg error" role="alert">{error}</p>}
          {picking && (
            <div class="gin-actions">
              <button class={`btn ${chosen && !sorted.valid ? "primary" : ""}`} disabled={!chosen || busy} onClick={() => send("discard", chosen!)}>
                {chosen ? `Discard ${cardText(chosen)}` : "Discard"}
              </button>
              <button class="btn knock" disabled={!chosen || busy || !sorted.valid} onClick={() => send("declare", chosen!)}>Declare</button>
            </div>
          )}
          {canDraw && (
            <div class="gin-actions">
              <button class="btn small-act" disabled={busy} onClick={() => {
                if (confirm(`Drop out of this deal for ${deal.dropCost} points?${deal.dropCost === FIRST_DROP ? "" : ` (${FIRST_DROP} only applies on your first turn.)`} You'll be back in for the next deal.`)) send("drop");
              }}>Drop ({deal.dropCost})</button>
              <button class="btn" disabled={busy} onClick={() => send("draw")}>Draw from deck</button>
              {canTake && <button class="btn primary" disabled={busy} onClick={() => send("take")}>Take {cardText(up!)}</button>}
            </div>
          )}
        </div>
      )}

      <div class="gin-more">
        {deal && deal.open.length > 0 && (
          <details class="history">
            <summary>Open pile ({deal.open.length})</summary>
            <p class="gin-gone">{[...deal.open].reverse().map((c) => <RummyFace key={c} c={c} wild={wild} />)}</p>
          </details>
        )}
        {view.results.length > 0 && (
          <details class="history past-hands" open={watching || view.phase === "finished"}>
            <summary>Finished deals ({view.results.length})</summary>
            {[...view.results].reverse().map((r, i) => (
              <details key={r.no} open={i === 0 && view.phase === "finished"}>
                <summary>{r.no}. {describeDeal(r, names)}</summary>
                <DealDetail r={r} names={names} />
              </details>
            ))}
          </details>
        )}
        {view.phase !== "finished" && !watching && !view.out[mine] && (
          <p class="leave"><button class="link-btn" onClick={() => { if (confirm("Leave this game for good? You can't come back to it.")) send("leave"); }}>Leave game</button></p>
        )}
      </div>
    </div>
  );
}
