import { rulesFor } from "../shared/constants";
import { Dictionary } from "../shared/dictionary";
import {
  applyCard, applyExchange, applyPass, describeCard, describeFound, type CardPlay, applyPlay, applyResign, createGame, MoveError,
  type GameState, type Move, viewFor,
} from "../shared/engine";
import {
  answerDraw, answerTakeback, applyChessMove, ChessError, chessViewFor, colorOf, createChessGame,
  CPU_LEVELS, describeChessEnd, isCpu, offerDraw, other, requestTakeback, resign, sideId, sideOf,
  turnOf, type ChessState, type Color, type Side,
} from "../shared/chess";
import * as Go from "../shared/go";
import * as Poker from "../shared/poker";
import * as Sea from "../shared/seabattle";
import { isChanged, isWorthless, tileLetter } from "../shared/constants";
import * as Gin from "../shared/gin";
import * as Rummy from "../shared/rummy";
import { sendPush, type VapidKeys } from "./webpush";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ADMIN_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

interface Player { id: string; name: string; token: string }

const FAMILY_TITLE = "Sarathys' Game Room";
const NEUTRAL_TITLE = "Game Room";
const SHORT_NAME = "Game Room";
const WORDS_PATH = "/words-v1.txt";

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ------------------------------------------------------------------ helpers

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const rng = (n: number) => {
  // Unbiased random integer in [0, n) from crypto.
  const max = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < max) return buf[0] % n;
  }
};

function randomId(bytes = 9): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function body<T>(req: Request): Promise<T> {
  try { return (await req.json()) as T; } catch { throw new HttpError(400, "Invalid request body."); }
}

let dictPromise: Promise<Dictionary> | null = null;
function getDictionary(env: Env, reqUrl: string): Promise<Dictionary> {
  if (!dictPromise) {
    dictPromise = env.ASSETS.fetch(new URL(WORDS_PATH, reqUrl).toString())
      .then((r) => { if (!r.ok) throw new Error(`word list: ${r.status}`); return r.text(); })
      .then((t) => new Dictionary(t))
      .catch((e) => { dictPromise = null; throw e; });
  }
  return dictPromise;
}

async function authPlayer(req: Request, env: Env): Promise<Player> {
  const h = req.headers.get("authorization") ?? "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!token) throw new HttpError(401, "Missing personal link.");
  const p = await env.DB.prepare("SELECT id, name, token FROM players WHERE token = ?").bind(token).first<Player>();
  if (!p) throw new HttpError(401, "This personal link is not valid. Ask for a new one.");
  return p;
}

function requireAdmin(req: Request, env: Env) {
  if (!env.ADMIN_KEY) throw new HttpError(503, "ADMIN_KEY is not configured on the server.");
  if (req.headers.get("x-admin-key") !== env.ADMIN_KEY) throw new HttpError(403, "Wrong admin key.");
}

interface GameRow { id: string; state: string; version: number; status: string; updated_at: number; kind?: string; room_id?: string }

async function loadGame(env: Env, id: string): Promise<GameRow> {
  const row = await env.DB.prepare("SELECT id, state, version, status, updated_at, kind, room_id FROM games WHERE id = ?")
    .bind(id).first<GameRow>();
  if (!row) throw new HttpError(404, "Game not found.");
  return row;
}

// ------------------------------------------------------------------ rooms

/** Family keeps the Sarathys name; every other room is named after its owner ("PViji's Game Room"). */
function titleOf(roomId: string, ownerName: string | null | undefined, privateName?: string | null): string {
  if (roomId === "family") return FAMILY_TITLE;
  if (privateName) return privateName; // a private room is called whatever its owner calls it
  return ownerName ? `${ownerName}'s Game Room` : NEUTRAL_TITLE;
}

async function roomTitle(env: Env, roomId: string | undefined): Promise<string> {
  const r = await env.DB.prepare(
    "SELECT r.id, p.name AS owner, CASE WHEN r.private THEN r.name END AS pname FROM rooms r LEFT JOIN players p ON p.id = r.owner_id WHERE r.id = ?",
  ).bind(roomId ?? "family").first<{ id: string; owner: string | null; pname: string | null }>();
  return r ? titleOf(r.id, r.owner, r.pname) : NEUTRAL_TITLE;
}

/** The title someone sees when they open their link: their Family room if they're in it, else their first room. */
async function titleForToken(env: Env, token: string): Promise<string> {
  const r = await env.DB.prepare(
    `SELECT r.id, o.name AS owner, CASE WHEN r.private THEN r.name END AS pname FROM players p
       JOIN room_members m ON m.player_id = p.id
       JOIN rooms r ON r.id = m.room_id
       LEFT JOIN players o ON o.id = r.owner_id
      WHERE p.token = ?
      ORDER BY (r.id = 'family') DESC, m.joined_at LIMIT 1`,
  ).bind(token).first<{ id: string; owner: string | null; pname: string | null }>();
  return r ? titleOf(r.id, r.owner, r.pname) : NEUTRAL_TITLE;
}

async function isRoomMember(env: Env, roomId: string, playerId: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 AS ok FROM room_members WHERE room_id = ? AND player_id = ?")
    .bind(roomId, playerId).first());
}

async function requireRoomMember(env: Env, roomId: string | undefined, playerId: string): Promise<string> {
  const id = String(roomId ?? "");
  if (!id || !(await isRoomMember(env, id, playerId))) throw new HttpError(403, "You are not in that room.");
  return id;
}

/** Everyone in a new game must belong to the room it's created in. */
async function requireAllInRoom(env: Env, roomId: string, ids: string[]) {
  const marks = ids.map(() => "?").join(",");
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM room_members WHERE room_id = ? AND player_id IN (${marks})`)
    .bind(roomId, ...ids).first<{ n: number }>();
  if ((r?.n ?? 0) !== ids.length) throw new HttpError(400, "Everyone in the game must be in this room.");
}

/** Players in a game can always see it; otherwise you must be a member of its room. */
async function requireCanView(env: Env, me: Player, row: GameRow) {
  const inGame = await env.DB.prepare("SELECT 1 AS ok FROM game_players WHERE game_id = ? AND player_id = ?")
    .bind(row.id, me.id).first();
  if (inGame) return;
  if (!(await isRoomMember(env, row.room_id ?? "family", me.id))) throw new HttpError(404, "Game not found.");
}

async function nameTakenInRoom(env: Env, roomId: string, name: string): Promise<boolean> {
  return !!(await env.DB.prepare(
    `SELECT 1 AS ok FROM players p JOIN room_members m ON m.player_id = p.id
      WHERE m.room_id = ? AND lower(p.name) = lower(?)`,
  ).bind(roomId, name).first());
}

function cleanName(name: unknown): string {
  const n = String(name ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
  if (!n) throw new HttpError(400, "Name is required.");
  return n;
}

async function addNewPlayerToRoom(env: Env, roomId: string, name: string, origin: string) {
  if (await nameTakenInRoom(env, roomId, name)) throw new HttpError(409, `There's already a ${name} in this room.`);
  const p = { id: randomId(), name, token: randomId(24) };
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO players (id, name, token, created_at) VALUES (?, ?, ?, ?)").bind(p.id, p.name, p.token, now),
    env.DB.prepare("INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)").bind(roomId, p.id, now),
  ]);
  return { id: p.id, name: p.name, link: `${origin}/p/${p.token}` };
}

/**
 * Removes someone from a room: they leave (resign) their active games there.
 * If they're no longer in any room, their link stops working.
 */
async function removeFromRoom(env: Env, roomId: string, playerId: string) {
  const { results } = await env.DB.prepare(
    `SELECT g.id, g.state, g.version, g.status, g.updated_at, g.kind, g.room_id FROM games g
       JOIN game_players gp ON gp.game_id = g.id
      WHERE g.room_id = ? AND gp.player_id = ? AND g.status = 'active'`,
  ).bind(roomId, playerId).all<GameRow>();
  const now = Date.now();
  for (const row of results) {
    const st = JSON.parse(row.state) as { kind?: string };
    try {
      if (st.kind === "chess") { const g = st as ChessState; const c = colorOf(g, playerId); if (c) resign(g, c); }
      else if (st.kind === "go") { const g = st as Go.GoState; const c = Go.colorOf(g, playerId); if (c) Go.resign(g, c); }
      else if (st.kind === "sea") { const g = st as Sea.SeaState; const s = Sea.seatOf(g, playerId); if (s !== null) Sea.resign(g, s); }
      else if (st.kind === "gin") { const g = st as Gin.GinState; const s = Gin.seatOf(g, playerId); if (s !== null) Gin.resign(g, s); }
      else if (st.kind === "rummy") { const g = st as Rummy.RummyState; const s = Rummy.seatOf(g, playerId); if (s !== null) Rummy.leave(g, s, rng); }
      else { const g = st as GameState; const seat = g.seats.indexOf(playerId); if (seat >= 0 && !g.resigned[seat]) applyResign(g, seat); }
    } catch { /* already over */ }
    const done = st.kind === "go" ? (st as Go.GoState).phase === "finished" : st.kind === "sea" || st.kind === "gin" || st.kind === "rummy" ? (st as Sea.SeaState | Gin.GinState | Rummy.RummyState).phase === "finished"
      : (st as { status?: string }).status === "finished";
    await env.DB.prepare("UPDATE games SET state = ?, version = version + 1, status = ?, updated_at = ? WHERE id = ?")
      .bind(JSON.stringify(st), done ? "finished" : "active", now, row.id).run();
  }
  if (await env.DB.prepare("SELECT 1 AS ok FROM poker_tables WHERE room_id = ?").bind(roomId).first()) {
    await changeTable(env, roomId, (t) => Poker.remove(t, playerId));
  }
  await env.DB.prepare("DELETE FROM room_members WHERE room_id = ? AND player_id = ?").bind(roomId, playerId).run();
  const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM room_members WHERE player_id = ?").bind(playerId).first<{ n: number }>();
  if (!left?.n) {
    await env.DB.batch([
      env.DB.prepare("UPDATE players SET token = ? WHERE id = ?").bind(`removed-${randomId(24)}`, playerId),
      env.DB.prepare("DELETE FROM push_subscriptions WHERE player_id = ?").bind(playerId),
    ]);
  }
}

// ------------------------------------------------------------------ private rooms

const INVITE_DAYS = 14;
/** Everyone in a private room. Their link opens it, so the admin page must never show or change them. */
const IN_PRIVATE = "(SELECT m.player_id FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE r.private = 1)";

async function requireOpenRoom(env: Env, roomId: string) {
  const r = await env.DB.prepare("SELECT private FROM rooms WHERE id = ?").bind(roomId).first<{ private: number }>();
  if (!r) throw new HttpError(404, "Unknown room.");
  if (r.private) throw new HttpError(403, "That room is private. Only its owner can manage it.");
}

async function requireOpenPlayer(env: Env, playerId: string) {
  const r = await env.DB.prepare(`SELECT 1 AS ok FROM players WHERE id = ? AND id NOT IN ${IN_PRIVATE}`).bind(playerId).first();
  if (!r) throw new HttpError(404, "Unknown player.");
}

async function newInvite(env: Env, label: string, roomId: string | null): Promise<string> {
  const code = randomId(18), now = Date.now();
  if (roomId) await env.DB.prepare("DELETE FROM room_invites WHERE room_id = ? AND used_at IS NULL").bind(roomId).run();
  await env.DB.prepare("INSERT INTO room_invites (code, room_id, label, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .bind(code, roomId, label, now, now + INVITE_DAYS * 86400000).run();
  return code;
}

/** Closes a private room for good: everyone's link stops working and its games are deleted. */
async function closeRoom(env: Env, roomId: string) {
  const { results } = await env.DB.prepare("SELECT player_id FROM room_members WHERE room_id = ?").bind(roomId).all<{ player_id: string }>();
  for (const p of results) await removeFromRoom(env, roomId, p.player_id);
  const games = "(SELECT id FROM games WHERE room_id = ?)";
  await env.DB.batch([
    ...["chat_messages", "chat_reads", "drafts", "game_players"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE game_id IN ${games}`).bind(roomId)),
    ...["games", "poker_tables", "poker_hands", "room_invites"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE room_id = ?`).bind(roomId)),
    env.DB.prepare("DELETE FROM rooms WHERE id = ?").bind(roomId),
  ]);
}

/** The page behind a one-time link. The person's new personal link goes to them alone. */
async function handleJoin(req: Request, env: Env, code: string, origin: string): Promise<Response> {
  const inv = await env.DB.prepare(
    `SELECT i.room_id, r.name AS room, r.owner_id FROM room_invites i LEFT JOIN rooms r ON r.id = i.room_id
      WHERE i.code = ? AND i.used_at IS NULL AND i.expires_at > ?`,
  ).bind(code, Date.now()).first<{ room_id: string | null; room: string | null; owner_id: string | null }>();
  if (!inv || (inv.room_id && !inv.owner_id)) throw new HttpError(404, "This link has already been used or has expired. Ask for a new one.");
  if (req.method === "GET") return json({ kind: inv.room_id ? "relink" : "setup" }); // looking doesn't use it up
  if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");

  const input = await body<{ name?: string; roomName?: string }>(req);
  const name = inv.room_id ? "" : cleanName(input.name), roomName = inv.room_id ? "" : cleanName(input.roomName);
  const now = Date.now();
  const used = await env.DB.prepare("UPDATE room_invites SET used_at = ? WHERE code = ? AND used_at IS NULL").bind(now, code).run();
  if (!used.meta.changes) throw new HttpError(409, "This link has just been used.");
  const token = randomId(24);
  if (inv.room_id) {
    await env.DB.batch([
      env.DB.prepare("UPDATE players SET token = ? WHERE id = ?").bind(token, inv.owner_id),
      env.DB.prepare("DELETE FROM push_subscriptions WHERE player_id = ?").bind(inv.owner_id),
      env.DB.prepare("UPDATE rooms SET link_replaced_at = ? WHERE id = ?").bind(now, inv.room_id),
    ]);
    return json({ link: `${origin}/p/${token}`, room: inv.room });
  }
  const playerId = randomId(), roomId = randomId(8);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO players (id, name, token, created_at) VALUES (?, ?, ?, ?)").bind(playerId, name, token, now),
    env.DB.prepare(`INSERT INTO rooms (id, name, owner_id, created_at, private, admin_label)
      SELECT ?, ?, ?, ?, 1, label FROM room_invites WHERE code = ?`).bind(roomId, roomName, playerId, now, code),
    env.DB.prepare("INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)").bind(roomId, playerId, now),
  ]);
  return json({ link: `${origin}/p/${token}`, room: roomName }, 201);
}

function vapid(env: Env, origin: string): VapidKeys | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || origin };
}

async function notify(
  env: Env, origin: string, playerIds: string[],
  build: (p: Player) => { title: string; body: string; url: string; tag: string },
  roomId?: string,
) {
  const keys = vapid(env, origin);
  if (!keys || playerIds.length === 0) return;
  const marks = playerIds.map(() => "?").join(",");
  // People in more than one room see which room a notification is about.
  let label: (id: string) => string = () => "";
  if (roomId) {
    const room = await env.DB.prepare("SELECT name FROM rooms WHERE id = ?").bind(roomId).first<{ name: string }>();
    const { results: counts } = await env.DB.prepare(
      `SELECT player_id, COUNT(*) AS n FROM room_members WHERE player_id IN (${marks}) GROUP BY player_id`,
    ).bind(...playerIds).all<{ player_id: string; n: number }>();
    const multi = new Set(counts.filter((c) => c.n > 1).map((c) => c.player_id));
    if (room) label = (id) => (multi.has(id) ? ` (${room.name})` : "");
  }
  const { results } = await env.DB.prepare(
    `SELECT s.endpoint, s.p256dh, s.auth, p.id, p.name, p.token
       FROM push_subscriptions s JOIN players p ON p.id = s.player_id
      WHERE s.player_id IN (${marks})`,
  ).bind(...playerIds).all<{ endpoint: string; p256dh: string; auth: string } & Player>();
  await Promise.all(results.map(async (r) => {
    try {
      const msg = build(r);
      const res = await sendPush(r, { ...msg, title: msg.title + label(r.id) }, keys);
      if (res.gone) await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(r.endpoint).run();
    } catch (e) {
      console.error("push failed", e);
    }
  }));
}

function describeMove(g: GameState, m: Move): string {
  const who = g.names[m.seat];
  switch (m.kind) {
    case "play": {
      const main = m.words?.[0]?.w ?? "";
      return `${who} played ${main} for ${m.score}${m.bingo ? ` (all ${rulesFor(g.variant).rackSize} tiles!)` : ""}${describeFound(m)}.`;
    }
    case "exchange": return `${who} swapped ${m.count} tile${m.count === 1 ? "" : "s"}.`;
    case "pass": return `${who} passed.`;
    case "resign": return `${who} left the game.`;
    case "card": return `${who} ${describeCard(m, (s) => g.names[s])}.`;
  }
}

/** The whole last turn for a notification: any card played, then the word. */
function describeTurn(g: GameState): string {
  let i = g.moves.length - 1;
  const seat = g.moves[i].seat;
  while (i > 0 && g.wild && g.moves[i - 1].seat === seat && g.moves.length - i < 3) i--;
  return g.moves.slice(i).map((m) => describeMove(g, m)).join(" ");
}

function gameLabel(g: GameState, forPlayer: string): string {
  const others = g.names.filter((_, i) => g.seats[i] !== forPlayer);
  return `with ${others.join(" & ")}`;
}

function chessSummary(row: GameRow, g: ChessState, playerId: string) {
  const mine = colorOf(g, playerId);
  const turn = turnOf(g);
  const last = g.moves[g.moves.length - 1];
  const lastBy = last ? sideOf(g, g.moves.length % 2 === 1 ? "w" : "b").name : "";
  const opp = mine ? sideOf(g, other(mine)) : g.black;
  return {
    id: row.id,
    kind: "chess" as const,
    status: g.status,
    updatedAt: row.updated_at,
    opponent: opp.name,
    myColor: mine,
    myTurn: g.status === "active" && turn === mine,
    turnName: sideOf(g, turn).name,
    cpuTurn: g.status === "active" && isCpu(sideOf(g, turn)),
    moveNumber: Math.floor(g.moves.length / 2) + 1,
    lastMove: last ? `${lastBy} played ${last.san}` : null,
    result: g.result ?? null,
    endText: g.status === "finished" ? describeChessEnd(g) : null,
    pending: g.drawOffer && g.drawOffer !== mine ? "draw" : g.takeback && g.takeback !== mine ? "takeback" : null,
  };
}

function goSummary(row: GameRow, g: Go.GoState, playerId: string) {
  const mine = Go.colorOf(g, playerId);
  const turn = Go.turnOf(g);
  const opp = mine ? Go.playerOf(g, Go.other(mine)) : g.white;
  const last = g.moves[g.moves.length - 1];
  const lastText = last
    ? `${Go.playerOf(g, last.color).name} ${last.point === null ? "passed" : `played ${Go.pointName(g.size, last.point)}`}`
    : null;
  const needsMe = g.phase === "play" ? turn === mine : g.phase === "scoring" ? !!mine && !g.accepted.includes(mine) : false;
  return {
    id: row.id,
    kind: "go" as const,
    status: g.phase === "finished" ? "finished" as const : "active" as const,
    updatedAt: row.updated_at,
    opponent: opp.name,
    myColor: mine,
    size: g.size,
    phase: g.phase,
    myTurn: needsMe,
    turnName: Go.playerOf(g, turn).name,
    moveNumber: g.moves.length + 1,
    lastMove: lastText,
    winnerIsMe: g.result ? g.result.winner === mine : null,
    endText: g.phase === "finished" ? Go.describeGoEnd(g) : null,
    pending: g.takeback && g.takeback !== mine ? "takeback" : null,
  };
}

function seaSummary(row: GameRow, g: Sea.SeaState, playerId: string) {
  const seat = Sea.seatOf(g, playerId)!;
  const them = seat === 0 ? 1 : 0;
  const last = g.salvos[g.salvos.length - 1];
  const lastText = last
    ? `${g.players[last.by].name} fired ${last.shots.length}: ${last.shots.filter((x) => x.hit).length} hit${last.shots.filter((x) => x.hit).length === 1 ? "" : "s"}`
    : null;
  const myTurn = g.phase === "setup" ? !g.fleets[seat] : g.phase === "battle" && Sea.shooterOf(g) === seat;
  return {
    id: row.id,
    kind: "sea" as const,
    status: g.phase === "finished" ? "finished" as const : "active" as const,
    updatedAt: row.updated_at,
    opponent: g.players[them].name,
    vsCpu: Sea.isCpu(g.players[them]),
    size: g.size,
    phase: g.phase,
    myTurn,
    turnName: g.phase === "battle" ? g.players[Sea.shooterOf(g)].name : g.players[them].name,
    myShips: g.phase === "setup" ? null : Sea.shipsAfloat(g, seat),
    theirShips: g.phase === "setup" ? null : Sea.shipsAfloat(g, them),
    lastMove: g.phase === "setup" ? (g.fleets[seat] ? `Waiting for ${g.players[them].name} to place ships` : "Place your ships") : lastText,
    winnerIsMe: g.result ? (g.result.winner === null ? null : g.result.winner === seat) : null,
    endText: g.phase === "finished" ? Sea.describeSeaEnd(g) : null,
  };
}

function ginSummary(row: GameRow, g: Gin.GinState, playerId: string) {
  const seat = Gin.seatOf(g, playerId)!, them = Gin.other(seat);
  return {
    id: row.id,
    kind: "gin" as const,
    status: g.phase === "finished" ? "finished" as const : "active" as const,
    updatedAt: row.updated_at,
    opponent: g.players[them].name,
    dealNo: g.deal?.no ?? g.results.length,
    myTurn: g.deal?.turn === seat,
    turnName: g.deal ? g.players[g.deal.turn].name : "",
    myScore: g.scores[seat],
    theirScore: g.scores[them],
    lastMove: ginLast(g),
    winnerIsMe: g.result ? g.result.winner === seat : null,
    endText: g.phase === "finished" ? Gin.describeEnd(g) : null,
  };
}

/** The last thing that happened: in this deal, or how the one before it ended. */
function ginLast(g: Gin.GinState): string | null {
  const names: [string, string] = [g.players[0].name, g.players[1].name];
  const last = g.results[g.results.length - 1];
  return (g.deal && Gin.describeLast(g.deal.log, names)) ?? (last ? Gin.describeDeal(last, names) : null);
}

function rummySummary(row: GameRow, g: Rummy.RummyState, playerId: string) {
  const seat = Rummy.seatOf(g, playerId)!;
  return {
    id: row.id,
    kind: "rummy" as const,
    status: g.phase === "finished" ? "finished" as const : "active" as const,
    updatedAt: row.updated_at,
    others: g.players.filter((_, s) => s !== seat).map((p) => p.name),
    dealNo: g.deal?.no ?? g.results.length,
    deals: g.deals,
    myTurn: g.deal?.turn === seat,
    left: g.out[seat],
    turnName: g.deal ? g.players[g.deal.turn].name : "",
    scores: g.players.map((p, s) => ({ name: s === seat ? "You" : p.name, score: g.scores[s] })),
    lastMove: rummyLast(g),
    winnerIsMe: g.winners ? g.winners.includes(seat) : null,
    endText: g.phase === "finished" ? Rummy.describeEnd(g) : null,
  };
}

function rummyLast(g: Rummy.RummyState): string | null {
  const names = g.players.map((p) => p.name), last = g.results[g.results.length - 1];
  return (g.deal && Rummy.describeLast(g.deal.log, names)) ?? (last ? Rummy.describeDeal(last, names) : null);
}

/** A short description of any game, for people watching rather than playing. */
function watchSummary(row: GameRow) {
  const parsed = JSON.parse(row.state) as GameState | ChessState | Go.GoState | Sea.SeaState | Gin.GinState | Rummy.RummyState;
  const base = { id: row.id, updatedAt: row.updated_at };
  if ((parsed as ChessState).kind === "chess") {
    const g = parsed as ChessState;
    const last = g.moves[g.moves.length - 1];
    return {
      ...base, kind: "chess" as const, title: `${g.white.name} vs ${g.black.name}`,
      status: g.status, turnName: sideOf(g, turnOf(g)).name,
      lastMove: last ? `${sideOf(g, g.moves.length % 2 === 1 ? "w" : "b").name} played ${last.san}` : null,
      endText: g.status === "finished" ? describeChessEnd(g) : null,
    };
  }
  if ((parsed as Go.GoState).kind === "go") {
    const g = parsed as Go.GoState;
    const last = g.moves[g.moves.length - 1];
    return {
      ...base, kind: "go" as const, title: `${g.black.name} vs ${g.white.name} (${g.size}x${g.size})`,
      status: g.phase === "finished" ? "finished" : "active", turnName: g.phase === "scoring" ? "Counting" : Go.playerOf(g, Go.turnOf(g)).name,
      lastMove: last ? `${Go.playerOf(g, last.color).name} ${last.point === null ? "passed" : `played ${Go.pointName(g.size, last.point)}`}` : null,
      endText: g.phase === "finished" ? Go.describeGoEnd(g) : null,
    };
  }
  if ((parsed as Rummy.RummyState).kind === "rummy") {
    const g = parsed as Rummy.RummyState;
    return {
      ...base, kind: "rummy" as const, title: g.players.map((p) => p.name).join(", "),
      status: g.phase === "finished" ? "finished" as const : "active" as const,
      turnName: g.deal ? g.players[g.deal.turn].name : "",
      scores: g.players.map((p, i) => ({ name: p.name, score: g.scores[i] })),
      lastMove: rummyLast(g),
      endText: g.phase === "finished" ? Rummy.describeEnd(g) : null,
    };
  }
  if ((parsed as Gin.GinState).kind === "gin") {
    const g = parsed as Gin.GinState;
    return {
      ...base, kind: "gin" as const, title: `${g.players[0].name} vs ${g.players[1].name}`,
      status: g.phase === "finished" ? "finished" as const : "active" as const,
      turnName: g.deal ? g.players[g.deal.turn].name : "",
      scores: g.players.map((p, i) => ({ name: p.name, score: g.scores[i] })),
      lastMove: ginLast(g),
      endText: g.phase === "finished" ? Gin.describeEnd(g) : null,
    };
  }
  if ((parsed as Sea.SeaState).kind === "sea") {
    const g = parsed as Sea.SeaState;
    const last = g.salvos[g.salvos.length - 1];
    return {
      ...base, kind: "sea" as const, title: `${g.players[0].name} vs ${g.players[1].name}`,
      status: g.phase === "finished" ? "finished" : "active",
      turnName: g.phase === "setup" ? "Placing ships" : g.players[Sea.shooterOf(g)].name,
      lastMove: last ? `${g.players[last.by].name} fired ${last.shots.length}, ${last.shots.filter((x) => x.hit).length} hit` : null,
      endText: g.phase === "finished" ? Sea.describeSeaEnd(g) : null,
    };
  }
  const g = parsed as GameState;
  const last = g.moves[g.moves.length - 1];
  return {
    ...base, kind: "words" as const, variant: g.variant ?? "standard", title: g.names.join(", "),
    status: g.status, turnName: g.names[g.turn],
    scores: g.seats.map((_, i) => ({ name: g.names[i], score: g.scores[i] })),
    lastMove: last ? describeMove(g, last) : null,
    endText: g.status === "finished" ? `${g.end!.winners.map((w) => g.names[w]).join(" & ")} won.` : null,
  };
}

function summary(row: GameRow, playerId: string) {
  const parsed = JSON.parse(row.state) as GameState | ChessState | Go.GoState | Sea.SeaState | Gin.GinState | Rummy.RummyState;
  if ((parsed as Sea.SeaState).kind === "sea") return seaSummary(row, parsed as Sea.SeaState, playerId);
  if ((parsed as Gin.GinState).kind === "gin") return ginSummary(row, parsed as Gin.GinState, playerId);
  if ((parsed as Rummy.RummyState).kind === "rummy") return rummySummary(row, parsed as Rummy.RummyState, playerId);
  if ((parsed as ChessState).kind === "chess") return chessSummary(row, parsed as ChessState, playerId);
  if ((parsed as Go.GoState).kind === "go") return goSummary(row, parsed as Go.GoState, playerId);
  const g = parsed as GameState;
  const last = g.moves[g.moves.length - 1];
  const mySeat = g.seats.indexOf(playerId);
  return {
    id: row.id,
    kind: "words" as const,
    variant: g.variant ?? "standard",
    status: g.status,
    updatedAt: row.updated_at,
    players: g.seats.map((id, i) => ({ id, name: g.names[i], score: g.scores[i], resigned: g.resigned[i] })),
    turn: g.turn,
    myTurn: g.status === "active" && g.turn === mySeat,
    lastMove: last ? describeMove(g, last) : null,
    winners: g.end?.winners ?? [],
    bagCount: g.bag.length,
  };
}

// ------------------------------------------------------------------ poker

class AlreadyPlayed extends Error {}
interface TableRow { state: string; version: number }
const readTable = (env: Env, roomId: string) =>
  env.DB.prepare("SELECT state, version FROM poker_tables WHERE room_id = ?").bind(roomId).first<TableRow>();

/** Applies a change to a room's table, trying again if someone else's change got in first. */
async function changeTable(env: Env, roomId: string, change: (t: Poker.PokerState) => void): Promise<{ t: Poker.PokerState; version: number }> {
  for (let tries = 0; tries < 6; tries++) {
    const row = await readTable(env, roomId);
    if (!row) {
      await env.DB.prepare("INSERT OR IGNORE INTO poker_tables (room_id, state, version, updated_at) VALUES (?, ?, 1, ?)")
        .bind(roomId, JSON.stringify(Poker.newTable()), Date.now()).run();
      continue;
    }
    const t = JSON.parse(row.state) as Poker.PokerState;
    change(t); // throws if it isn't allowed
    const r = await env.DB.prepare("UPDATE poker_tables SET state = ?, version = version + 1, updated_at = ? WHERE room_id = ? AND version = ?")
      .bind(JSON.stringify(t), Date.now(), roomId, row.version).run();
    if (!r.meta.changes) continue;
    if (t.hand?.over) {
      // Rewritten when someone shows their cards; a later write must never undo an earlier show.
      await env.DB.prepare(
        `INSERT INTO poker_hands (room_id, hand_no, data) VALUES (?1, ?2, ?3)
           ON CONFLICT (room_id, hand_no) DO UPDATE SET data = ?3 WHERE (SELECT version FROM poker_tables WHERE room_id = ?1) = ?4`,
      ).bind(roomId, t.hand.no, JSON.stringify(Poker.recordOf(t.hand)), row.version + 1).run();
    }
    return { t, version: row.version + 1 };
  }
  throw new HttpError(409, "The table is busy. Please try again.");
}

async function handlePoker(req: Request, env: Env, ctx: ExecutionContext, url: URL, me: Player, rid: string, history: boolean): Promise<Response> {
  const roomId = await requireRoomMember(env, rid, me.id);
  const room = await env.DB.prepare("SELECT poker FROM rooms WHERE id = ?").bind(roomId).first<{ poker: number }>();
  if (!room?.poker) throw new HttpError(404, "This room doesn't have a poker table.");

  if (history) {
    const { results } = await env.DB.prepare("SELECT data FROM poker_hands WHERE room_id = ? ORDER BY hand_no DESC LIMIT 40")
      .bind(roomId).all<{ data: string }>();
    return json({ hands: results.map((r) => Poker.historyFor(JSON.parse(r.data) as Poker.HandRecord, me.id)) });
  }

  const view = async (t: Poker.PokerState, version: number) => {
    const { results } = await env.DB.prepare("SELECT player_id FROM room_members WHERE room_id = ?").bind(roomId).all<{ player_id: string }>();
    const members = new Set(results.map((r) => r.player_id));
    const v = Poker.pokerViewFor(t, me.id, version);
    return json({ ...v, leaders: v.leaders.filter((l) => members.has(l.id) || Poker.isCpu(l.id)), roomTitle: await roomTitle(env, roomId) });
  };

  if (req.method === "GET") {
    const since = Number(url.searchParams.get("since") ?? NaN);
    let row = await readTable(env, roomId);
    // Computer players act when someone at the table next checks for news. Whoever asks first makes the move.
    // The next hand is dealt the same way, but only for someone sitting there to see it.
    const due = (t: Poker.PokerState) => {
      const at = Poker.seatOf(t, me.id) >= 0 ? Poker.dealAt(t) : null;
      return Poker.cpuDue(t, Date.now()) ? "cpu" : at !== null && Date.now() >= at ? "deal" : null;
    };
    if (row && due(JSON.parse(row.state) as Poker.PokerState)) {
      try {
        const { t, version } = await changeTable(env, roomId, (t) => {
          const what = due(t);
          if (!what) throw new AlreadyPlayed();
          if (what === "cpu") Poker.playCpu(t, rng);
          else Poker.deal(t, me.id, t.handNo, rng);
        });
        return view(t, version);
      } catch (e) {
        if (!(e instanceof AlreadyPlayed)) throw e;
        row = await readTable(env, roomId);
      }
    }
    const version = row?.version ?? 0;
    if (since === version) return json({ unchanged: true, version });
    return view(row ? JSON.parse(row.state) as Poker.PokerState : Poker.newTable(), version);
  }
  if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");

  const input = await body<{ do?: string; seq?: number; to?: number; amount?: number; afterHand?: number; id?: string }>(req);
  let nudge: string | null = null;
  const { t, version } = await changeTable(env, roomId, (t) => {
    const now = Date.now();
    switch (input.do) {
      case "fold": case "check": case "call": case "raise":
        return Poker.act(t, me.id, { do: input.do, to: input.to, seq: input.seq }, now);
      case "deal": return Poker.deal(t, me.id, input.afterHand, rng, now);
      case "sit": return Poker.sit(t, me.id, me.name, input.amount);
      case "top-up": return Poker.topUp(t, me.id, input.amount);
      case "add-cpu": return Poker.addCpu(t, me.id);
      case "remove-cpu": return Poker.removeCpu(t, me.id, input.id);
      case "leave": return Poker.leave(t, me.id);
      case "stay": return Poker.stay(t, me.id);
      case "sit-out": return Poker.sitOut(t, me.id);
      case "show": return Poker.show(t, me.id);
      case "reset": return Poker.resetBankroll(t, me.id, me.name);
      case "act-for": return Poker.actForAbsent(t, me.id, me.name, input.seq, now);
      case "nudge": {
        const p = Poker.running(t) && t.hand.toAct !== null ? t.hand.players[t.hand.toAct] : null;
        if (!p || p.id === me.id || Poker.isCpu(p.id)) throw new HttpError(400, "There's no one to nudge.");
        if (now - (t.nudgedAt ?? 0) < 20_000) throw new HttpError(429, "They've just been nudged. Give them a moment.");
        t.nudgedAt = now;
        nudge = p.id;
        return;
      }
      case "invite":
        if (now - (t.calledAt ?? 0) < 5 * 60_000) throw new HttpError(429, "Everyone has just been called. Try again in a few minutes.");
        t.calledAt = now;
        return;
      default: throw new HttpError(400, "Unknown action.");
    }
  });
  const link = (p: Player) => `/p/${p.token}/poker/${roomId}`;
  if (nudge) {
    ctx.waitUntil(notify(env, url.origin, [nudge], (p) => ({
      title: "Poker: it's on you", body: `${me.name} is waiting for you to act.`, url: link(p), tag: `poker-${roomId}`,
    }), roomId));
  }
  if (input.do === "invite") {
    const { results } = await env.DB.prepare("SELECT player_id FROM room_members WHERE room_id = ?").bind(roomId).all<{ player_id: string }>();
    const away = results.map((r) => r.player_id).filter((id) => id !== me.id && Poker.seatOf(t, id) < 0);
    ctx.waitUntil(notify(env, url.origin, away, (p) => ({
      title: "Poker table is open", body: `${me.name} wants to play. Come and take a seat.`, url: link(p), tag: `poker-${roomId}`,
    }), roomId));
  }
  return view(t, version);
}

// ------------------------------------------------------------------ routes

async function handleApi(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const origin = url.origin;

  // --- public
  if (path === "/api/push/key" && method === "GET") {
    return json({ publicKey: env.VAPID_PUBLIC_KEY ?? null });
  }
  let m = /^\/api\/manifest\/([\w-]+)$/.exec(path);
  if (m && method === "GET") {
    const title = await titleForToken(env, m[1]);
    return new Response(JSON.stringify({
      name: title,
      short_name: SHORT_NAME,
      start_url: `/p/${m[1]}`,
      scope: "/",
      display: "standalone",
      orientation: "portrait",
      background_color: "#f6efe3",
      theme_color: "#7a2e1f",
      icons: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "/icons/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    }), { headers: { "content-type": "application/manifest+json", "cache-control": "no-store" } });
  }

  m = /^\/api\/join\/([\w-]+)$/.exec(path);
  if (m) return handleJoin(req, env, m[1], origin);

  // --- admin
  if (path === "/api/admin/private-rooms" && method === "POST") {
    requireAdmin(req, env);
    const code = await newInvite(env, cleanName((await body<{ label?: string }>(req)).label), null);
    return json({ link: `${origin}/join/${code}` }, 201);
  }
  m = /^\/api\/admin\/invites\/([\w-]+)$/.exec(path);
  if (m && method === "DELETE") {
    requireAdmin(req, env);
    await env.DB.prepare("DELETE FROM room_invites WHERE code = ? AND used_at IS NULL").bind(m[1]).run();
    return json({ ok: true });
  }
  m = /^\/api\/admin\/private-rooms\/([\w-]+)(\/relink)?$/.exec(path);
  if (m) {
    requireAdmin(req, env);
    const r = await env.DB.prepare("SELECT admin_label FROM rooms WHERE id = ? AND private = 1").bind(m[1]).first<{ admin_label: string | null }>();
    if (!r) throw new HttpError(404, "Unknown room.");
    if (m[2] && method === "POST") return json({ link: `${origin}/join/${await newInvite(env, r.admin_label ?? "Private room", m[1])}` }, 201);
    if (!m[2] && method === "DELETE") { await closeRoom(env, m[1]); return json({ ok: true }); }
  }
  if (path === "/api/admin/players") {
    requireAdmin(req, env);
    if (method === "GET") {
      const { results } = await env.DB.prepare(
        `SELECT id, name, token FROM players WHERE token NOT LIKE 'removed-%' AND id NOT IN ${IN_PRIVATE} ORDER BY created_at`,
      ).all<Player>();
      const { results: mem } = await env.DB.prepare("SELECT room_id, player_id FROM room_members").all<{ room_id: string; player_id: string }>();
      return json({
        players: results.map((p) => ({
          ...p, link: `${origin}/p/${p.token}`,
          rooms: mem.filter((m) => m.player_id === p.id).map((m) => m.room_id),
        })),
      });
    }
    if (method === "POST") {
      const { name, roomId } = await body<{ name?: string; roomId?: string }>(req);
      const room = await env.DB.prepare("SELECT id FROM rooms WHERE id = ?").bind(roomId || "family").first<{ id: string }>();
      if (!room) throw new HttpError(400, "Unknown room.");
      await requireOpenRoom(env, room.id);
      const player = await addNewPlayerToRoom(env, room.id, cleanName(name), origin);
      return json({ player }, 201);
    }
  }

  if (path === "/api/admin/rooms") {
    requireAdmin(req, env);
    if (method === "GET") {
      const { results: rooms } = await env.DB.prepare(
        "SELECT r.id, r.name, r.owner_id, r.created_at, r.private, r.admin_label FROM rooms r ORDER BY r.created_at",
      ).all<{ id: string; name: string; owner_id: string | null; created_at: number; private: number; admin_label: string | null }>();
      const { results: mem } = await env.DB.prepare(
        "SELECT m.room_id, p.id, p.name FROM room_members m JOIN players p ON p.id = m.player_id ORDER BY p.name",
      ).all<{ room_id: string; id: string; name: string }>();
      const { results: counts } = await env.DB.prepare(
        "SELECT room_id, SUM(status = 'active') AS active, COUNT(*) AS total FROM games GROUP BY room_id",
      ).all<{ room_id: string; active: number; total: number }>();
      const { results: invites } = await env.DB.prepare(
        "SELECT code, room_id, label, expires_at FROM room_invites WHERE used_at IS NULL AND expires_at > ? ORDER BY created_at",
      ).bind(Date.now()).all<{ code: string; room_id: string | null; label: string; expires_at: number }>();
      return json({
        privateRooms: rooms.filter((r) => r.private).map((r) => ({
          id: r.id, label: r.admin_label ?? "Private room", createdAt: r.created_at, people: mem.filter((m) => m.room_id === r.id).length,
          activeGames: counts.find((c) => c.room_id === r.id)?.active ?? 0,
        })),
        invites: invites.map((i) => ({ code: i.code, label: i.label, relink: !!i.room_id, expiresAt: i.expires_at, link: `${origin}/join/${i.code}` })),
        rooms: rooms.filter((r) => !r.private).map((r) => ({
          id: r.id, name: r.name, ownerId: r.owner_id,
          members: mem.filter((m) => m.room_id === r.id).map((m) => ({ id: m.id, name: m.name })),
          activeGames: counts.find((c) => c.room_id === r.id)?.active ?? 0,
        })),
      });
    }
    if (method === "POST") {
      const { name, ownerId } = await body<{ name?: string; ownerId?: string }>(req);
      const owner = await env.DB.prepare("SELECT id FROM players WHERE id = ?").bind(ownerId ?? "").first<{ id: string }>();
      if (!owner) throw new HttpError(400, "Choose an owner for the room.");
      await requireOpenPlayer(env, owner.id);
      const id = randomId(8);
      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO rooms (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)").bind(id, cleanName(name), owner.id, now),
        env.DB.prepare("INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)").bind(id, owner.id, now),
      ]);
      return json({ id }, 201);
    }
  }
  m = /^\/api\/admin\/rooms\/([\w-]+)$/.exec(path);
  if (m && method === "POST") {
    requireAdmin(req, env);
    await requireOpenRoom(env, m[1]);
    const { name, ownerId } = await body<{ name?: string; ownerId?: string }>(req);
    if (ownerId) await requireOpenPlayer(env, ownerId);
    if (name !== undefined) await env.DB.prepare("UPDATE rooms SET name = ? WHERE id = ?").bind(cleanName(name), m[1]).run();
    if (ownerId) {
      if (!(await isRoomMember(env, m[1], ownerId))) {
        await env.DB.prepare("INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)").bind(m[1], ownerId, Date.now()).run();
      }
      await env.DB.prepare("UPDATE rooms SET owner_id = ? WHERE id = ?").bind(ownerId, m[1]).run();
    }
    return json({ ok: true });
  }
  m = /^\/api\/admin\/rooms\/([\w-]+)\/members(?:\/([\w-]+))?$/.exec(path);
  if (m) {
    requireAdmin(req, env);
    await requireOpenRoom(env, m[1]);
    if (method === "POST" && !m[2]) {
      const { playerId } = await body<{ playerId?: string }>(req);
      const p = await env.DB.prepare("SELECT id, name FROM players WHERE id = ?").bind(playerId ?? "").first<{ id: string; name: string }>();
      if (!p) throw new HttpError(400, "Unknown player.");
      await requireOpenPlayer(env, p.id);
      if (await isRoomMember(env, m[1], p.id)) return json({ ok: true });
      if (await nameTakenInRoom(env, m[1], p.name)) throw new HttpError(409, `There's already a ${p.name} in this room.`);
      await env.DB.prepare("INSERT INTO room_members (room_id, player_id, joined_at) VALUES (?, ?, ?)").bind(m[1], p.id, Date.now()).run();
      return json({ ok: true });
    }
    if (method === "DELETE" && m[2]) {
      await removeFromRoom(env, m[1], m[2]);
      return json({ ok: true });
    }
  }
  m = /^\/api\/admin\/players\/([\w-]+)\/reset-link$/.exec(path);
  if (m && method === "POST") {
    requireAdmin(req, env);
    await requireOpenPlayer(env, m[1]);
    const token = randomId(24);
    const r = await env.DB.prepare("UPDATE players SET token = ? WHERE id = ?").bind(token, m[1]).run();
    if (!r.meta.changes) throw new HttpError(404, "Player not found.");
    await env.DB.prepare("DELETE FROM push_subscriptions WHERE player_id = ?").bind(m[1]).run();
    return json({ link: `${origin}/p/${token}` });
  }

  // --- player
  const me = await authPlayer(req, env);

  m = /^\/api\/poker\/([\w-]+)(\/history)?$/.exec(path);
  if (m) return handlePoker(req, env, ctx, url, me, m[1], !!m[2]);

  if (path === "/api/me" && method === "GET") {
    const { results: myRooms } = await env.DB.prepare(
      `SELECT r.id, r.name, r.owner_id, r.poker, o.name AS owner, CASE WHEN r.private THEN r.name END AS pname FROM rooms r JOIN room_members m ON m.room_id = r.id
        LEFT JOIN players o ON o.id = r.owner_id
        WHERE m.player_id = ? ORDER BY r.created_at`,
    ).bind(me.id).all<{ id: string; name: string; owner_id: string | null; owner: string | null; poker: number; pname: string | null }>();
    if (!myRooms.length) throw new HttpError(403, "You're not in any room yet.");
    const wanted = url.searchParams.get("room");
    const room = myRooms.find((r) => r.id === wanted) ?? myRooms[0];
    const { results: allMine } = await env.DB.prepare(
      `SELECT g.id, g.state, g.version, g.status, g.updated_at, g.kind, g.room_id
         FROM games g JOIN game_players gp ON gp.game_id = g.id
        WHERE gp.player_id = ?
        ORDER BY g.updated_at DESC LIMIT 100`,
    ).bind(me.id).all<GameRow>();
    const summaries = allMine.map((r) => ({ row: r, s: summary(r, me.id) }));
    const results = summaries.filter((x) => x.row.room_id === room.id).map((x) => x.row);
    const others = await env.DB.prepare(
      `SELECT p.id, p.name FROM players p JOIN room_members m ON m.player_id = p.id
        WHERE m.room_id = ? AND p.id != ? ORDER BY p.name`,
    ).bind(room.id, me.id).all<{ id: string; name: string }>();
    const unread = await env.DB.prepare(
      `SELECT m.game_id AS game_id, COUNT(*) AS n
         FROM chat_messages m
         JOIN game_players gp ON gp.game_id = m.game_id AND gp.player_id = ?1
         LEFT JOIN chat_reads r ON r.game_id = m.game_id AND r.player_id = ?1
        WHERE m.player_id != ?1 AND m.id > COALESCE(r.last_read_id, 0)
        GROUP BY m.game_id`,
    ).bind(me.id).all<{ game_id: string; n: number }>();
    const unreadBy = new Map(unread.results.map((u) => [u.game_id, u.n]));
    // Other family members' games, to watch: active ones plus anything finished in the last 14 days.
    const familyGames = await env.DB.prepare(
      `SELECT id, state, version, status, updated_at, kind FROM games
        WHERE id NOT IN (SELECT game_id FROM game_players WHERE player_id = ?)
          AND room_id = ?
          AND (status = 'active' OR updated_at > ?)
        ORDER BY updated_at DESC LIMIT 30`,
    ).bind(me.id, room.id, Date.now() - 14 * 86400000).all<GameRow>();
    let poker: { seated: string[]; playing: boolean; myTurn: boolean } | null = null;
    if (room.poker) {
      const row = await readTable(env, room.id);
      const t = row ? JSON.parse(row.state) as Poker.PokerState : Poker.newTable();
      const h = Poker.running(t) ? t.hand : null;
      poker = {
        seated: t.seats.flatMap((s) => (s ? [s.name] : [])), playing: !!h,
        myTurn: !!h && h.toAct !== null && h.players[h.toAct].id === me.id,
      };
    }
    return json({
      poker,
      me: { id: me.id, name: me.name },
      room: { id: room.id, name: room.name, title: titleOf(room.id, room.owner, room.pname), isOwner: room.owner_id === me.id },
      rooms: myRooms.map((r) => ({
        id: r.id, name: r.name, title: titleOf(r.id, r.owner, r.pname), isOwner: r.owner_id === me.id,
        turns: summaries.filter((x) => x.row.room_id === r.id && x.s.status === "active" && x.s.myTurn).length,
      })),
      family: others.results,
      games: results.map((r) => ({ ...summary(r, me.id), unreadChat: unreadBy.get(r.id) ?? 0 })),
      familyGames: familyGames.results.map(watchSummary),
    });
  }

  if (path === "/api/games" && method === "POST") {
    const { playerIds, variant, liveTries, roomId: rid } = await body<{ playerIds?: string[]; variant?: string; liveTries?: boolean; roomId?: string }>(req);
    const roomId = await requireRoomMember(env, rid, me.id);
    const v = variant === "mega" || variant === "wild" ? variant : "standard";
    const ids = [...new Set([me.id, ...(playerIds ?? [])])];
    if (ids.length < 2 || ids.length > 4) throw new HttpError(400, "Pick 1 to 3 other players.");
    const marks = ids.map(() => "?").join(",");
    const { results: players } = await env.DB.prepare(`SELECT id, name FROM players WHERE id IN (${marks})`)
      .bind(...ids).all<{ id: string; name: string }>();
    if (players.length !== ids.length) throw new HttpError(400, "Unknown player.");
    await requireAllInRoom(env, roomId, ids);
    const g = createGame(players, rng, v);
    if (liveTries === false) g.liveTries = false;
    const id = randomId(8);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO games (id, state, version, status, created_by, created_at, updated_at, room_id) VALUES (?, ?, 0, ?, ?, ?, ?, ?)")
        .bind(id, JSON.stringify(g), g.status, me.id, now, now, roomId),
      ...g.seats.map((pid, seat) =>
        env.DB.prepare("INSERT INTO game_players (game_id, player_id, seat) VALUES (?, ?, ?)").bind(id, pid, seat)),
    ]);
    ctx.waitUntil(notify(env, origin, g.seats.filter((p) => p !== me.id), (p) => ({
      title: `New ${v === "wild" ? "Mega Wild" : v === "mega" ? "Mega Word Battle" : "game"} ${gameLabel(g, p.id)}`,
      body: g.seats[g.turn] === p.id
        ? `${me.name} started a game. You go first!`
        : `${me.name} started a game. ${g.names[g.turn]} goes first.`,
      url: `/p/${p.token}/g/${id}`,
      tag: `game-${id}`,
    }), roomId));
    return json({ id }, 201);
  }

  m = /^\/api\/games\/([\w-]+)$/.exec(path);
  if (m && method === "GET") {
    const row = await loadGame(env, m[1]);
    await requireCanView(env, me, row);
    const since = url.searchParams.get("since");
    if (since !== null && Number(since) === row.version) return json({ unchanged: true, version: row.version });
    const g = JSON.parse(row.state) as GameState;
    if ((g as unknown as { kind?: string }).kind) throw new HttpError(404, "Game not found.");
    return json({ ...viewFor(g, me.id, row.id, row.version), roomTitle: await roomTitle(env, row.room_id) });
  }

  m = /^\/api\/games\/([\w-]+)\/move$/.exec(path);
  if (m && method === "POST") {
    const input = await body<{
      version?: number; action?: string;
      tiles?: { r: number; c: number; l: string; b?: boolean; t?: string }[]; letters?: string[]; play?: CardPlay;
    }>(req);
    const row = await loadGame(env, m[1]);
    const g = JSON.parse(row.state) as GameState;
    if ((g as unknown as { kind?: string }).kind) throw new HttpError(404, "Game not found.");
    const seat = g.seats.indexOf(me.id);
    if (seat < 0) throw new HttpError(403, "You are not in this game.");
    if (typeof input.version === "number" && input.version !== row.version) {
      throw new HttpError(409, "The game changed since you loaded it. Refreshing...");
    }
    const prevTurn = g.turn;
    let move: Move;
    switch (input.action) {
      case "play": {
        if (!Array.isArray(input.tiles)) throw new HttpError(400, "No tiles.");
        const dict = await getDictionary(env, req.url);
        move = applyPlay(g, seat, input.tiles, { isWord: (w) => dict.has(w) });
        break;
      }
      case "exchange":
        move = applyExchange(g, seat, Array.isArray(input.letters) ? input.letters : [], rng);
        break;
      case "card": {
        if (!input.play || typeof input.play !== "object") throw new HttpError(400, "No card.");
        const dict = await getDictionary(env, req.url);
        move = applyCard(g, seat, input.play, { isWord: (w) => dict.has(w), rng });
        break;
      }
      case "pass": move = applyPass(g, seat); break;
      case "resign": move = applyResign(g, seat); break;
      default: throw new HttpError(400, "Unknown action.");
    }
    const now = Date.now();
    const res = await env.DB.prepare(
      "UPDATE games SET state = ?, version = version + 1, status = ?, updated_at = ? WHERE id = ? AND version = ?",
    ).bind(JSON.stringify(g), g.status, now, row.id, row.version).run();
    if (!res.meta.changes) throw new HttpError(409, "Someone else moved at the same time. Refreshing...");
    // Their move is made, so their live try is gone.
    ctx.waitUntil(env.DB.prepare("DELETE FROM drafts WHERE game_id = ? AND player_id = ?").bind(row.id, me.id).run());

    const text = describeTurn(g);
    if (g.status === "finished") {
      const winners = g.end!.winners.map((s) => g.names[s]).join(" & ");
      ctx.waitUntil(notify(env, origin, g.seats.filter((p) => p !== me.id), (p) => ({
        title: `Game over ${gameLabel(g, p.id)}`,
        body: `${text} ${winners} won!`,
        url: `/p/${p.token}/g/${row.id}`,
        tag: `game-${row.id}`,
      }), row.room_id));
    } else if (g.turn !== prevTurn && g.seats[g.turn] !== me.id) {
      const nextId = g.seats[g.turn];
      ctx.waitUntil(notify(env, origin, [nextId], (p) => ({
        title: `Your turn ${gameLabel(g, p.id)}`,
        body: text,
        url: `/p/${p.token}/g/${row.id}`,
        tag: `game-${row.id}`,
      }), row.room_id));
    }
    return json(viewFor(g, me.id, row.id, row.version + 1));
  }

  m = /^\/api\/rooms\/([\w-]+)(\/manage|\/members(?:\/([\w-]+))?)?$/.exec(path);
  if (m) {
    const room = await env.DB.prepare("SELECT id, name, owner_id, poker, private, link_replaced_at FROM rooms WHERE id = ?").bind(m[1]).first<{ id: string; name: string; owner_id: string | null; poker: number; private: number; link_replaced_at: number | null }>();
    if (!room || room.owner_id !== me.id) throw new HttpError(403, "Only the room's owner can manage it.");
    if (m[2] === "/manage" && method === "GET") {
      const { results } = await env.DB.prepare(
        `SELECT p.id, p.name, p.token, (SELECT COUNT(*) FROM room_members x WHERE x.player_id = p.id) AS rooms
           FROM players p JOIN room_members m ON m.player_id = p.id WHERE m.room_id = ? ORDER BY m.joined_at`,
      ).bind(room.id).all<{ id: string; name: string; token: string; rooms: number }>();
      return json({
        room: { id: room.id, name: room.name, poker: !!room.poker, private: !!room.private, linkReplacedAt: room.link_replaced_at },
        members: results.map((p) => ({
          id: p.id, name: p.name, isOwner: p.id === room.owner_id,
          // An owner only gets links for people who belong solely to their room (a link opens all of someone's rooms).
          link: p.id !== room.owner_id && p.rooms === 1 ? `${origin}/p/${p.token}` : null,
        })),
      });
    }
    if (m[2] === "/members" && method === "POST") {
      const { name } = await body<{ name?: string }>(req);
      return json({ player: await addNewPlayerToRoom(env, room.id, cleanName(name), origin) }, 201);
    }
    if (m[2]?.startsWith("/members/") && m[3] && method === "DELETE") {
      if (m[3] === me.id) throw new HttpError(400, "You can't remove yourself from your own room.");
      if (!(await isRoomMember(env, room.id, m[3]))) throw new HttpError(404, "Not a member of this room.");
      await removeFromRoom(env, room.id, m[3]);
      return json({ ok: true });
    }
    if (!m[2] && method === "POST") {
      const { name, poker } = await body<{ name?: string; poker?: boolean }>(req);
      if (typeof poker === "boolean") {
        await env.DB.prepare("UPDATE rooms SET poker = ? WHERE id = ?").bind(poker ? 1 : 0, room.id).run();
        return json({ ok: true });
      }
      await env.DB.prepare("UPDATE rooms SET name = ? WHERE id = ?").bind(cleanName(name), room.id).run();
      return json({ ok: true });
    }
    throw new HttpError(405, "Method not allowed.");
  }

  m = /^\/api\/games\/([\w-]+)\/live-tries$/.exec(path);
  if (m && method === "POST") {
    // Any player can switch live tries off for the whole game; only that player can switch it back on.
    const { on } = await body<{ on?: boolean }>(req);
    const row = await loadGame(env, m[1]);
    const g = JSON.parse(row.state) as GameState;
    if ((g as unknown as { kind?: string }).kind || !g.seats.includes(me.id)) throw new HttpError(403, "You are not in this game.");
    if (on) {
      if (g.liveTries !== false) return json(viewFor(g, me.id, row.id, row.version));
      if (g.liveTriesOffBy !== me.id) throw new HttpError(403, "Only the player who switched live tries off can switch them back on.");
      delete g.liveTries; delete g.liveTriesOffBy;
    } else {
      g.liveTries = false; g.liveTriesOffBy = me.id;
    }
    const res = await env.DB.prepare("UPDATE games SET state = ?, version = version + 1 WHERE id = ? AND version = ?")
      .bind(JSON.stringify(g), row.id, row.version).run();
    if (!res.meta.changes) throw new HttpError(409, "The game changed at the same time. Please try again.");
    if (!on) await env.DB.prepare("DELETE FROM drafts WHERE game_id = ?").bind(row.id).run();
    return json(viewFor(g, me.id, row.id, row.version + 1));
  }

  m = /^\/api\/games\/([\w-]+)\/drafts?$/.exec(path);
  if (m) return handleDrafts(req, env, me, m[1], path.endsWith("/draft"));

  m = /^\/api\/games\/([\w-]+)\/chat(\/read)?$/.exec(path);
  if (m) return handleChat(req, env, ctx, url, me, m[1], !!m[2]);

  if (path.startsWith("/api/chess")) return handleChess(req, env, ctx, url, me);
  if (path === "/api/go" || path.startsWith("/api/go/")) return handleGo(req, env, ctx, url, me);
  if (path === "/api/sea" || path.startsWith("/api/sea/")) return handleSea(req, env, ctx, url, me);
  if (path === "/api/gin" || path.startsWith("/api/gin/")) return handleGin(req, env, ctx, url, me);
  if (path === "/api/rummy" || path.startsWith("/api/rummy/")) return handleRummy(req, env, ctx, url, me);

  // Lets the client preview words without shipping the full list (fallback path).
  if (path === "/api/words/check" && method === "POST") {
    const { words } = await body<{ words?: string[] }>(req);
    const dict = await getDictionary(env, req.url);
    const list = (words ?? []).slice(0, 20).map((w) => String(w));
    return json({ invalid: list.filter((w) => !dict.has(w)) });
  }

  if (path === "/api/push/subscribe" && method === "POST") {
    const sub = await body<{ endpoint?: string; keys?: { p256dh?: string; auth?: string } }>(req);
    if (!sub.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) {
      throw new HttpError(400, "Invalid subscription.");
    }
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (endpoint, player_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    ).bind(sub.endpoint, me.id, sub.keys.p256dh, sub.keys.auth, Date.now()).run();
    return json({ ok: true });
  }

  if (path === "/api/push/test" && method === "POST") {
    if (!vapid(env, origin)) throw new HttpError(503, "Notifications are not configured on the server.");
    await notify(env, origin, [me.id], (p) => ({
      title: "Notifications are on",
      body: `You'll hear from ${SHORT_NAME} when it's your turn, ${p.name}.`,
      url: `/p/${p.token}`,
      tag: "test",
    }));
    return json({ ok: true });
  }

  throw new HttpError(404, "Not found.");
}

// ------------------------------------------------------------------ live tries (word games)

const DRAFT_TTL_MS = 3 * 60 * 1000;

async function handleDrafts(req: Request, env: Env, me: Player, gameId: string, isSave: boolean): Promise<Response> {
  // GET /drafts: anyone in the family can see live tries (players and watchers), except their own.
  if (!isSave && req.method === "GET") {
    const row = await loadGame(env, gameId);
    await requireCanView(env, me, row);
    if ((JSON.parse(row.state) as GameState).liveTries === false) return json({ drafts: [] });
    const { results } = await env.DB.prepare(
      `SELECT d.player_id, p.name, d.tiles, d.updated_at FROM drafts d JOIN players p ON p.id = d.player_id
        WHERE d.game_id = ? AND d.player_id != ? AND d.updated_at > ?`,
    ).bind(gameId, me.id, Date.now() - DRAFT_TTL_MS).all<{ player_id: string; name: string; tiles: string; updated_at: number }>();
    return json({ drafts: results.map((r) => ({ playerId: r.player_id, name: r.name, tiles: JSON.parse(r.tiles), at: r.updated_at })) });
  }
  // POST /draft: save (or clear) my own try. Only players in this word game, and only tiles from my rack.
  if (isSave && req.method === "POST") {
    const { tiles } = await body<{ tiles?: { r: number; c: number; l: string; b?: boolean; t?: string }[] }>(req);
    const list = Array.isArray(tiles) ? tiles : [];
    if (list.length === 0) {
      await env.DB.prepare("DELETE FROM drafts WHERE game_id = ? AND player_id = ?").bind(gameId, me.id).run();
      return json({ ok: true });
    }
    const row = await loadGame(env, gameId);
    const g = JSON.parse(row.state) as GameState;
    if ((g as unknown as { kind?: string }).kind) throw new HttpError(400, "Live tries are only for word games.");
    const seat = g.seats.indexOf(me.id);
    if (seat < 0) throw new HttpError(403, "You are not in this game.");
    if (g.status !== "active" || g.liveTries === false) return json({ ok: true });
    const size = g.board.length;
    const rack = [...g.racks[seat]];
    const clean: { r: number; c: number; l: string; b?: true }[] = [];
    for (const t of list.slice(0, rack.length)) {
      const r = Number(t.r), c = Number(t.c), l = String(t.l ?? "").toUpperCase();
      if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0 || r >= size || c >= size) continue;
      if (!/^[A-Z]$/.test(l) || g.board[r][c]) continue;
      const own = typeof t.t === "string" && isChanged(t.t) && tileLetter(t.t) === l ? t.t : t.b ? "?" : l;
      const i = rack.indexOf(own);
      if (i < 0) continue; // only letters actually on my rack
      rack.splice(i, 1);
      clean.push(isWorthless(own) ? { r, c, l, b: true } : { r, c, l });
    }
    await env.DB.prepare(
      `INSERT INTO drafts (game_id, player_id, tiles, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(game_id, player_id) DO UPDATE SET tiles = excluded.tiles, updated_at = excluded.updated_at`,
    ).bind(gameId, me.id, JSON.stringify(clean), Date.now()).run();
    return json({ ok: true });
  }
  throw new HttpError(405, "Method not allowed.");
}

// ------------------------------------------------------------------ chat

const CHAT_MAX_LENGTH = 500;
const CHAT_PAGE = 200;

interface ChatRow { id: number; player_id: string; name: string; body: string; created_at: number }

async function handleChat(
  req: Request, env: Env, ctx: ExecutionContext, url: URL, me: Player, gameId: string, isRead: boolean,
): Promise<Response> {
  const member = await env.DB.prepare("SELECT 1 AS ok FROM game_players WHERE game_id = ? AND player_id = ?")
    .bind(gameId, me.id).first<{ ok: number }>();
  if (!member) throw new HttpError(403, "You are not in this game.");
  const toMsg = (r: ChatRow) => ({ id: r.id, playerId: r.player_id, name: r.name, body: r.body, at: r.created_at });

  if (isRead && req.method === "POST") {
    const { lastId } = await body<{ lastId?: number }>(req);
    const id = Math.max(0, Math.floor(Number(lastId) || 0));
    await env.DB.prepare(
      `INSERT INTO chat_reads (game_id, player_id, last_read_id) VALUES (?, ?, ?)
       ON CONFLICT(game_id, player_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)`,
    ).bind(gameId, me.id, id).run();
    return json({ ok: true });
  }

  if (!isRead && req.method === "GET") {
    const after = Math.max(0, Math.floor(Number(url.searchParams.get("after")) || 0));
    const { results } = await env.DB.prepare(
      `SELECT * FROM (
         SELECT m.id, m.player_id, p.name, m.body, m.created_at
           FROM chat_messages m JOIN players p ON p.id = m.player_id
          WHERE m.game_id = ? AND m.id > ?
          ORDER BY m.id DESC LIMIT ${CHAT_PAGE}
       ) ORDER BY id`,
    ).bind(gameId, after).all<ChatRow>();
    const read = await env.DB.prepare("SELECT last_read_id FROM chat_reads WHERE game_id = ? AND player_id = ?")
      .bind(gameId, me.id).first<{ last_read_id: number }>();
    return json({ messages: results.map(toMsg), lastReadId: read?.last_read_id ?? 0 });
  }

  if (!isRead && req.method === "POST") {
    const { text } = await body<{ text?: string }>(req);
    const clean = String(text ?? "").replace(/\r\n?/g, "\n").trim();
    if (!clean) throw new HttpError(400, "Type a message first.");
    if (clean.length > CHAT_MAX_LENGTH) throw new HttpError(400, `Messages can be up to ${CHAT_MAX_LENGTH} characters.`);
    const now = Date.now();
    const row = await env.DB.prepare(
      "INSERT INTO chat_messages (game_id, player_id, body, created_at) VALUES (?, ?, ?, ?) RETURNING id",
    ).bind(gameId, me.id, clean, now).first<{ id: number }>();
    const id = row!.id;
    await env.DB.prepare(
      `INSERT INTO chat_reads (game_id, player_id, last_read_id) VALUES (?, ?, ?)
       ON CONFLICT(game_id, player_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)`,
    ).bind(gameId, me.id, id).run();

    const { results: others } = await env.DB.prepare(
      "SELECT player_id FROM game_players WHERE game_id = ? AND player_id != ?",
    ).bind(gameId, me.id).all<{ player_id: string }>();
    const kind = await env.DB.prepare("SELECT kind, room_id FROM games WHERE id = ?").bind(gameId).first<{ kind: string; room_id: string }>();
    const seg = kind?.kind === "chess" ? "c" : kind?.kind === "go" ? "go" : kind?.kind === "sea" ? "sea" : kind?.kind === "gin" ? "gin" : kind?.kind === "rummy" ? "rummy" : "g";
    const label = kind?.kind === "chess" ? "Chess" : kind?.kind === "go" ? "Go" : kind?.kind === "sea" ? "Sea Battle" : kind?.kind === "gin" ? "Gin Rummy" : kind?.kind === "rummy" ? "Indian Rummy" : "Word Battles";
    const preview = clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
    ctx.waitUntil(notify(env, url.origin, others.map((o) => o.player_id), (p) => ({
      title: `${me.name} (${label} chat)`,
      body: preview,
      url: `/p/${p.token}/${seg}/${gameId}?chat=1`,
      tag: `chat-${gameId}`,
    }), kind?.room_id));
    return json({ message: { id, playerId: me.id, name: me.name, body: clean, at: now } }, 201);
  }

  throw new HttpError(405, "Method not allowed.");
}

// ------------------------------------------------------------------ chess

const CHESS_ACTIONS = [
  "move", "cpu-move", "resign", "offer-draw", "accept-draw", "decline-draw",
  "takeback", "accept-takeback", "decline-takeback",
] as const;
type ChessAction = (typeof CHESS_ACTIONS)[number];

async function handleChess(req: Request, env: Env, ctx: ExecutionContext, url: URL, me: Player): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const origin = url.origin;

  if (path === "/api/chess" && method === "POST") {
    const input = await body<{ opponentId?: string; cpuLevel?: number; color?: "w" | "b" | "random"; roomId?: string }>(req);
    const roomId = await requireRoomMember(env, input.roomId, me.id);
    const meSide: Side = { id: me.id, name: me.name };
    let opp: Side;
    if (input.cpuLevel !== undefined) {
      const level = Number(input.cpuLevel);
      if (!CPU_LEVELS.includes(level as (typeof CPU_LEVELS)[number])) throw new HttpError(400, "Pick a level from 1 to 8.");
      opp = { cpu: level, name: `Computer (level ${level})` };
    } else {
      if (!input.opponentId || input.opponentId === me.id) throw new HttpError(400, "Pick an opponent.");
      const p = await env.DB.prepare("SELECT id, name FROM players WHERE id = ?").bind(input.opponentId)
        .first<{ id: string; name: string }>();
      if (!p) throw new HttpError(400, "Unknown player.");
      await requireAllInRoom(env, roomId, [p.id]);
      opp = { id: p.id, name: p.name };
    }
    const myColor: Color = input.color === "w" || input.color === "b" ? input.color : rng(2) === 0 ? "w" : "b";
    const g = createChessGame(myColor === "w" ? meSide : opp, myColor === "w" ? opp : meSide);
    const id = randomId(8);
    const now = Date.now();
    const humans = [g.white, g.black].map(sideId).filter((x): x is string => !!x);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO games (id, state, version, status, created_by, created_at, updated_at, kind, room_id) VALUES (?, ?, 0, ?, ?, ?, ?, 'chess', ?)")
        .bind(id, JSON.stringify(g), g.status, me.id, now, now, roomId),
      ...humans.map((pid, seat) =>
        env.DB.prepare("INSERT INTO game_players (game_id, player_id, seat) VALUES (?, ?, ?)").bind(id, pid, seat)),
    ]);
    if (!isCpu(opp)) {
      const oppColor = other(myColor);
      ctx.waitUntil(notify(env, origin, [opp.id], (p) => ({
        title: `New chess game with ${me.name}`,
        body: oppColor === "w" ? "You play White, so it's your move." : `You play Black. ${me.name} moves first.`,
        url: `/p/${p.token}/c/${id}`,
        tag: `chess-${id}`,
      }), roomId));
    }
    return json({ id }, 201);
  }

  let m = /^\/api\/chess\/([\w-]+)$/.exec(path);
  if (m && method === "GET") {
    const row = await loadGame(env, m[1]);
    await requireCanView(env, me, row);
    const since = url.searchParams.get("since");
    if (since !== null && Number(since) === row.version) return json({ unchanged: true, version: row.version });
    const g = JSON.parse(row.state) as ChessState;
    if (g.kind !== "chess") throw new HttpError(404, "Game not found.");
    return json({ ...chessViewFor(g, me.id, row.id, row.version), roomTitle: await roomTitle(env, row.room_id) }); // non-players get a read-only view
  }

  m = /^\/api\/chess\/([\w-]+)\/action$/.exec(path);
  if (m && method === "POST") {
    const input = await body<{ version?: number; action?: ChessAction; uci?: string }>(req);
    const row = await loadGame(env, m[1]);
    const g = JSON.parse(row.state) as ChessState;
    if (g.kind !== "chess") throw new HttpError(404, "Game not found.");
    const color = colorOf(g, me.id);
    if (!color) throw new HttpError(403, "You are not in this game.");
    if (typeof input.version === "number" && input.version !== row.version) {
      throw new HttpError(409, "The game changed since you loaded it. Refreshing...");
    }
    const oppSide = sideOf(g, other(color));
    const oppId = sideId(oppSide);
    let note: { title: string; body: string } | null = null;
    switch (input.action) {
      case "move": {
        const mv = applyChessMove(g, color, String(input.uci ?? ""));
        note = { title: `Your move vs ${me.name}`, body: `${me.name} played ${mv.san}.` };
        break;
      }
      case "cpu-move": {
        // The human's browser runs the engine and submits the computer's move.
        if (!isCpu(oppSide)) throw new HttpError(400, "Not a game against the computer.");
        applyChessMove(g, other(color), String(input.uci ?? ""));
        break;
      }
      case "resign":
        resign(g, color);
        break;
      case "offer-draw":
        offerDraw(g, color);
        if (g.status === "active") note = { title: `Draw offer from ${me.name}`, body: "Open the game to accept or decline." };
        break;
      case "accept-draw": answerDraw(g, color, true); break;
      case "decline-draw":
        answerDraw(g, color, false);
        note = { title: `${me.name} declined your draw offer`, body: "The game goes on." };
        break;
      case "takeback":
        requestTakeback(g, color);
        if (g.takeback) note = { title: `${me.name} asks to take back a move`, body: "Open the game to allow or refuse." };
        break;
      case "accept-takeback":
        answerTakeback(g, color, true);
        note = { title: `${me.name} allowed your takeback`, body: "It's your move again." };
        break;
      case "decline-takeback":
        answerTakeback(g, color, false);
        note = { title: `${me.name} refused the takeback`, body: "It's still their move." };
        break;
      default:
        throw new HttpError(400, "Unknown action.");
    }
    const now = Date.now();
    const res = await env.DB.prepare(
      "UPDATE games SET state = ?, version = version + 1, status = ?, updated_at = ? WHERE id = ? AND version = ?",
    ).bind(JSON.stringify(g), g.status, now, row.id, row.version).run();
    if (!res.meta.changes) throw new HttpError(409, "The game changed at the same time. Refreshing...");

    if (oppId) {
      if (g.status === "finished") note = { title: `Chess with ${me.name}: game over`, body: describeChessEnd(g) };
      if (note) {
        const n = note;
        ctx.waitUntil(notify(env, origin, [oppId], (p) => ({ ...n, url: `/p/${p.token}/c/${row.id}`, tag: `chess-${row.id}` }), row.room_id));
      }
    }
    return json(chessViewFor(g, me.id, row.id, row.version + 1));
  }

  throw new HttpError(404, "Not found.");
}

// ------------------------------------------------------------------ go

async function handleGo(req: Request, env: Env, ctx: ExecutionContext, url: URL, me: Player): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const origin = url.origin;

  if (path === "/api/go" && method === "POST") {
    const input = await body<{ opponentId?: string; size?: number; handicap?: number; color?: "b" | "w" | "random"; roomId?: string }>(req);
    const roomId = await requireRoomMember(env, input.roomId, me.id);
    if (!input.opponentId || input.opponentId === me.id) throw new HttpError(400, "Pick an opponent.");
    const opp = await env.DB.prepare("SELECT id, name FROM players WHERE id = ?").bind(input.opponentId)
      .first<{ id: string; name: string }>();
    if (!opp) throw new HttpError(400, "Unknown player.");
    await requireAllInRoom(env, roomId, [opp.id]);
    const size = Number(input.size) as Go.GoSize;
    const handicap = Number(input.handicap ?? 0);
    // With a handicap, the person who set it up takes the colour they chose (Black receives the stones).
    const myColor: Go.GoColor = input.color === "b" || input.color === "w" ? input.color : rng(2) === 0 ? "b" : "w";
    const mine = { id: me.id, name: me.name };
    const g = Go.createGoGame(myColor === "b" ? mine : opp, myColor === "b" ? opp : mine, size, handicap);
    const id = randomId(8);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO games (id, state, version, status, created_by, created_at, updated_at, kind, room_id) VALUES (?, ?, 0, 'active', ?, ?, ?, 'go', ?)")
        .bind(id, JSON.stringify(g), me.id, now, now, roomId),
      env.DB.prepare("INSERT INTO game_players (game_id, player_id, seat) VALUES (?, ?, 0)").bind(id, g.black.id),
      env.DB.prepare("INSERT INTO game_players (game_id, player_id, seat) VALUES (?, ?, 1)").bind(id, g.white.id),
    ]);
    const oppColor = Go.other(myColor);
    const first = Go.turnOf(g);
    ctx.waitUntil(notify(env, origin, [opp.id], (p) => ({
      title: `New Go game with ${me.name}`,
      body: `${size}x${size}${handicap ? `, ${handicap} handicap stones` : ""}. You play ${oppColor === "b" ? "Black" : "White"}${first === oppColor ? ", and it's your move." : "."}`,
      url: `/p/${p.token}/go/${id}`,
      tag: `go-${id}`,
    }), roomId));
    return json({ id }, 201);
  }

  let m = /^\/api\/go\/([\w-]+)$/.exec(path);
  if (m && method === "GET") {
    const row = await loadGame(env, m[1]);
    await requireCanView(env, me, row);
    const since = url.searchParams.get("since");
    if (since !== null && Number(since) === row.version) return json({ unchanged: true, version: row.version });
    const g = JSON.parse(row.state) as Go.GoState;
    if (g.kind !== "go") throw new HttpError(404, "Game not found.");
    return json({ ...Go.goViewFor(g, me.id, row.id, row.version), roomTitle: await roomTitle(env, row.room_id) }); // non-players get a read-only view
  }

  m = /^\/api\/go\/([\w-]+)\/action$/.exec(path);
  if (m && method === "POST") {
    const input = await body<{ version?: number; action?: string; point?: number }>(req);
    const row = await loadGame(env, m[1]);
    const g = JSON.parse(row.state) as Go.GoState;
    if (g.kind !== "go") throw new HttpError(404, "Game not found.");
    const color = Go.colorOf(g, me.id);
    if (!color) throw new HttpError(403, "You are not in this game.");
    if (typeof input.version === "number" && input.version !== row.version) {
      throw new HttpError(409, "The game changed since you loaded it. Refreshing...");
    }
    const opp = Go.playerOf(g, Go.other(color));
    let note: { title: string; body: string } | null = null;
    switch (input.action) {
      case "play": {
        const mv = Go.playStone(g, color, Number(input.point));
        note = { title: `Your move vs ${me.name} (Go)`, body: `${me.name} played ${Go.pointName(g.size, mv.point!)}${mv.captured ? `, capturing ${mv.captured}` : ""}.` };
        break;
      }
      case "pass":
        Go.pass(g, color);
        note = g.phase === "scoring"
          ? { title: `Go with ${me.name}: time to count`, body: "Both of you passed. Mark any dead stones, then accept the score." }
          : { title: `Your move vs ${me.name} (Go)`, body: `${me.name} passed. If you pass too, the game is counted.` };
        break;
      case "resign": Go.resign(g, color); break;
      case "takeback":
        Go.requestTakeback(g, color);
        note = { title: `${me.name} asks to take back a move`, body: "Open the Go game to allow or refuse." };
        break;
      case "accept-takeback":
        Go.answerTakeback(g, color, true);
        note = { title: `${me.name} allowed your takeback`, body: "It's your move again." };
        break;
      case "decline-takeback":
        Go.answerTakeback(g, color, false);
        note = { title: `${me.name} refused the takeback`, body: "It's still their move." };
        break;
      case "toggle-dead":
        Go.toggleDead(g, Number(input.point));
        note = { title: `${me.name} changed the dead stones`, body: "Check the count in your Go game and accept it, or resume play." };
        break;
      case "accept-score":
        Go.acceptScore(g, color);
        if (g.phase !== "finished") note = { title: `${me.name} accepted the count`, body: "Accept it too to finish the game, or resume play." };
        break;
      case "resume":
        Go.resumePlay(g, color);
        note = { title: `${me.name} resumed the Go game`, body: "Play continues until you both pass again." };
        break;
      default:
        throw new HttpError(400, "Unknown action.");
    }
    const now = Date.now();
    const status = g.phase === "finished" ? "finished" : "active";
    const res = await env.DB.prepare(
      "UPDATE games SET state = ?, version = version + 1, status = ?, updated_at = ? WHERE id = ? AND version = ?",
    ).bind(JSON.stringify(g), status, now, row.id, row.version).run();
    if (!res.meta.changes) throw new HttpError(409, "The game changed at the same time. Refreshing...");
    if (g.phase === "finished") note = { title: `Go with ${me.name}: game over`, body: Go.describeGoEnd(g) };
    if (note) {
      const n = note;
      ctx.waitUntil(notify(env, origin, [opp.id], (p) => ({ ...n, url: `/p/${p.token}/go/${row.id}`, tag: `go-${row.id}` }), row.room_id));
    }
    return json(Go.goViewFor(g, me.id, row.id, row.version + 1));
  }

  throw new HttpError(404, "Not found.");
}

// ------------------------------------------------------------------ sea battle

/** Plays the computer's salvos while it's the computer's turn. */
function runSeaCpu(g: Sea.SeaState) {
  while (g.phase === "battle") {
    const shooter = Sea.shooterOf(g);
    const side = g.players[shooter];
    if (!Sea.isCpu(side)) break;
    Sea.fire(g, shooter, Sea.cpuSalvo(g, shooter, side.cpu, rng));
  }
}

function describeSalvo(g: Sea.SeaState, salvo: Sea.Salvo): string {
  const hits = salvo.shots.filter((s) => s.hit).length;
  const sunk = salvo.shots.filter((s) => s.sunk).map((s) => Sea.specOf(g.size, s.sunk!).name);
  return `${hits} hit${hits === 1 ? "" : "s"} from ${salvo.shots.length} shot${salvo.shots.length === 1 ? "" : "s"}`
    + (sunk.length ? `, sank your ${sunk.join(" and ")}` : "");
}

async function handleSea(req: Request, env: Env, ctx: ExecutionContext, url: URL, me: Player): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const origin = url.origin;

  if (path === "/api/sea" && method === "POST") {
    const input = await body<{ opponentId?: string; cpu?: Sea.SeaCpu; size?: number; roomId?: string }>(req);
    const roomId = await requireRoomMember(env, input.roomId, me.id);
    const size = Number(input.size) as Sea.SeaSize;
    let opp: Sea.SeaSide;
    if (input.cpu) {
      if (input.cpu !== "easy" && input.cpu !== "smart") throw new HttpError(400, "Pick Easy or Smart.");
      opp = { cpu: input.cpu, name: input.cpu === "easy" ? "Computer (easy)" : "Computer (smart)" };
    } else {
      if (!input.opponentId || input.opponentId === me.id) throw new HttpError(400, "Pick an opponent.");
      const p = await env.DB.prepare("SELECT id, name FROM players WHERE id = ?").bind(input.opponentId)
        .first<{ id: string; name: string }>();
      if (!p) throw new HttpError(400, "Unknown player.");
      await requireAllInRoom(env, roomId, [p.id]);
      opp = { id: p.id, name: p.name };
    }
    const g = Sea.createSeaGame({ id: me.id, name: me.name }, opp, size, rng);
    const id = randomId(8);
    const now = Date.now();
    const humans = g.players.map(Sea.sideId).filter((x): x is string => !!x);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO games (id, state, version, status, created_by, created_at, updated_at, kind, room_id) VALUES (?, ?, 0, 'active', ?, ?, ?, 'sea', ?)")
        .bind(id, JSON.stringify(g), me.id, now, now, roomId),
      ...humans.map((pid, seat) => env.DB.prepare("INSERT INTO game_players (game_id, player_id, seat) VALUES (?, ?, ?)").bind(id, pid, seat)),
    ]);
    if (!Sea.isCpu(opp)) {
      ctx.waitUntil(notify(env, origin, [opp.id], (p) => ({
        title: `New Sea Battle with ${me.name}`,
        body: `${size}x${size} board. Place your ships to begin.`,
        url: `/p/${p.token}/sea/${id}`,
        tag: `sea-${id}`,
      }), roomId));
    }
    return json({ id }, 201);
  }

  let m = /^\/api\/sea\/([\w-]+)$/.exec(path);
  if (m && method === "GET") {
    const row = await loadGame(env, m[1]);
    await requireCanView(env, me, row);
    const since = url.searchParams.get("since");
    if (since !== null && Number(since) === row.version) return json({ unchanged: true, version: row.version });
    const g = JSON.parse(row.state) as Sea.SeaState;
    if (g.kind !== "sea") throw new HttpError(404, "Game not found.");
    // Non-players get a watcher's view with both fleets hidden.
    const roomT = await roomTitle(env, row.room_id);
    if (Sea.seatOf(g, me.id) === null) return json({ ...Sea.seaSpectatorView(g, row.id, row.version), roomTitle: roomT });
    return json({ ...Sea.seaViewFor(g, me.id, row.id, row.version), roomTitle: roomT });
  }

  m = /^\/api\/sea\/([\w-]+)\/action$/.exec(path);
  if (m && method === "POST") {
    const input = await body<{ version?: number; action?: string; fleet?: Sea.Ship[]; points?: number[] }>(req);
    const row = await loadGame(env, m[1]);
    const g = JSON.parse(row.state) as Sea.SeaState;
    if (g.kind !== "sea") throw new HttpError(404, "Game not found.");
    const seat = Sea.seatOf(g, me.id);
    if (seat === null) throw new HttpError(403, "You are not in this game.");
    // Placing ships happens in parallel, so it doesn't need the version check.
    if (input.action !== "place" && typeof input.version === "number" && input.version !== row.version) {
      throw new HttpError(409, "The game changed since you loaded it. Refreshing...");
    }
    const them = seat === 0 ? 1 : 0;
    const oppSide = g.players[them];
    let note: { title: string; body: string } | null = null;
    switch (input.action) {
      case "place":
        Sea.placeFleet(g, seat, Array.isArray(input.fleet) ? input.fleet : []);
        if (g.phase === "battle") {
          const firstName = g.players[g.first].name;
          note = { title: `Sea Battle with ${me.name}: battle stations!`, body: g.first === them ? "Both fleets are ready. You fire first." : `Both fleets are ready. ${firstName} fires first.` };
        } else {
          note = { title: `${me.name} has placed their ships`, body: "Place yours to start the Sea Battle." };
        }
        break;
      case "fire": {
        const salvo = Sea.fire(g, seat, Array.isArray(input.points) ? input.points : []);
        note = g.lastChance && g.phase === "battle"
          ? { title: `${me.name} sank your whole fleet!`, body: "You get one last salvo to draw the game." }
          : { title: `Your turn vs ${me.name} (Sea Battle)`, body: `${me.name}: ${describeSalvo(g, salvo)}.` };
        break;
      }
      case "resign": Sea.resign(g, seat); break;
      default: throw new HttpError(400, "Unknown action.");
    }
    runSeaCpu(g);

    const now = Date.now();
    const status = g.phase === "finished" ? "finished" : "active";
    // If both players place ships at the same instant, one gets a 409 and the app retries.
    const res = await env.DB.prepare(
      "UPDATE games SET state = ?, version = version + 1, status = ?, updated_at = ? WHERE id = ? AND version = ?",
    ).bind(JSON.stringify(g), status, now, row.id, row.version).run();
    if (!res.meta.changes) throw new HttpError(409, "The game changed at the same time. Please try again.");
    if (g.phase === "finished") note = { title: `Sea Battle with ${me.name}: game over`, body: Sea.describeSeaEnd(g) };
    const oppId = Sea.sideId(oppSide);
    if (note && oppId) {
      const n = note;
      ctx.waitUntil(notify(env, origin, [oppId], (p) => ({ ...n, url: `/p/${p.token}/sea/${row.id}`, tag: `sea-${row.id}` }), row.room_id));
    }
    return json(Sea.seaViewFor(g, me.id, row.id, row.version + 1));
  }

  throw new HttpError(404, "Not found.");
}

// ------------------------------------------------------------------ gin rummy

async function handleGin(req: Request, env: Env, ctx: ExecutionContext, url: URL, me: Player): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const origin = url.origin;

  if (path === "/api/gin" && method === "POST") {
    const input = await body<{ opponentId?: string; cpu?: boolean; roomId?: string }>(req);
    const roomId = await requireRoomMember(env, input.roomId, me.id);
    let opp: Gin.GinSide;
    if (input.cpu === true) opp = { cpu: true, name: "Computer" };
    else {
      if (!input.opponentId || input.opponentId === me.id) throw new HttpError(400, "Pick an opponent.");
      const p = await env.DB.prepare("SELECT id, name FROM players WHERE id = ?").bind(input.opponentId)
        .first<{ id: string; name: string }>();
      if (!p) throw new HttpError(400, "Unknown player.");
      await requireAllInRoom(env, roomId, [p.id]);
      opp = { id: p.id, name: p.name };
    }
    const g = Gin.createGin({ id: me.id, name: me.name }, opp, rng);
    Gin.runCpu(g, rng);
    const id = randomId(8);
    const now = Date.now();
    const humans = g.players.map(Gin.sideId).filter((x): x is string => !!x);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO games (id, state, version, status, created_by, created_at, updated_at, kind, room_id) VALUES (?, ?, 0, 'active', ?, ?, ?, 'gin', ?)")
        .bind(id, JSON.stringify(g), me.id, now, now, roomId),
      ...humans.map((pid, seat) => env.DB.prepare("INSERT INTO game_players (game_id, player_id, seat) VALUES (?, ?, ?)").bind(id, pid, seat)),
    ]);
    if (!Gin.isCpu(opp)) {
      ctx.waitUntil(notify(env, origin, [opp.id], (p) => ({
        title: `New Gin Rummy game with ${me.name}`,
        body: `First to ${Gin.TARGET} points. ${g.deal!.turn === 1 ? "You go first!" : `${me.name} goes first.`}`,
        url: `/p/${p.token}/gin/${id}`,
        tag: `gin-${id}`,
      }), roomId));
    }
    return json({ id }, 201);
  }

  let m = /^\/api\/gin\/([\w-]+)$/.exec(path);
  if (m && method === "GET") {
    const row = await loadGame(env, m[1]);
    await requireCanView(env, me, row);
    const since = url.searchParams.get("since");
    if (since !== null && Number(since) === row.version) return json({ unchanged: true, version: row.version });
    const g = JSON.parse(row.state) as Gin.GinState;
    if (g.kind !== "gin") throw new HttpError(404, "Game not found.");
    return json({ ...Gin.ginViewFor(g, me.id, row.id, row.version), roomTitle: await roomTitle(env, row.room_id) }); // people watching get neither hand
  }

  m = /^\/api\/gin\/([\w-]+)\/action$/.exec(path);
  if (m && method === "POST") {
    const input = await body<{ version?: number; action?: string; card?: string }>(req);
    const row = await loadGame(env, m[1]);
    const g = JSON.parse(row.state) as Gin.GinState;
    if (g.kind !== "gin") throw new HttpError(404, "Game not found.");
    const seat = Gin.seatOf(g, me.id);
    if (seat === null) throw new HttpError(403, "You are not in this game.");
    if (input.version !== row.version) throw new HttpError(409, "The game changed since you loaded it. Refreshing...");
    const deals = g.results.length;
    switch (input.action) {
      case "pass": Gin.pass(g, seat); break;
      case "take": Gin.take(g, seat); break;
      case "draw": Gin.draw(g, seat); break;
      case "discard": Gin.discard(g, seat, input.card, rng); break;
      case "knock": Gin.knock(g, seat, input.card, rng); break;
      case "resign": Gin.resign(g, seat); break;
      default: throw new HttpError(400, "Unknown action.");
    }
    Gin.runCpu(g, rng);

    const res = await env.DB.prepare(
      "UPDATE games SET state = ?, version = version + 1, status = ?, updated_at = ? WHERE id = ? AND version = ?",
    ).bind(JSON.stringify(g), g.phase === "finished" ? "finished" : "active", Date.now(), row.id, row.version).run();
    if (!res.meta.changes) throw new HttpError(409, "The game changed at the same time. Please try again.");

    const them = Gin.other(seat), oppId = Gin.sideId(g.players[them]);
    if (oppId) {
      const names: [string, string] = [g.players[0].name, g.players[1].name];
      const goes = g.deal?.turn === them;
      const note = g.phase === "finished" ? { title: `Gin Rummy with ${me.name}: game over`, body: Gin.describeEnd(g) }
        : g.results.length > deals ? {
          title: `Gin Rummy with ${me.name}: deal over`,
          body: `${Gin.describeDeal(g.results[deals], names)} ${goes ? "The next hand is dealt and you go first." : "The next hand is dealt."}`,
        }
        : goes ? { title: `Your turn vs ${me.name} (Gin Rummy)`, body: Gin.describeLast(g.deal!.log, names) ?? "" } : null;
      if (note) ctx.waitUntil(notify(env, origin, [oppId], (p) => ({ ...note, url: `/p/${p.token}/gin/${row.id}`, tag: `gin-${row.id}` }), row.room_id));
    }
    return json(Gin.ginViewFor(g, me.id, row.id, row.version + 1));
  }

  throw new HttpError(404, "Not found.");
}

// ------------------------------------------------------------------ indian rummy

async function saveRummy(env: Env, row: GameRow, g: Rummy.RummyState): Promise<boolean> {
  const res = await env.DB.prepare(
    "UPDATE games SET state = ?, version = version + 1, status = ?, updated_at = ? WHERE id = ? AND version = ?",
  ).bind(JSON.stringify(g), g.phase === "finished" ? "finished" : "active", Date.now(), row.id, row.version).run();
  return !!res.meta.changes;
}

/** Tells people what matters to them: the game or a deal has ended, or it's now their turn. */
async function notifyRummy(env: Env, origin: string, row: GameRow, g: Rummy.RummyState, was: { deals: number; turn: string | null }, me: Player) {
  const names = g.players.map((p) => p.name), others = g.players.filter((_, s) => !g.out[s]).map(Rummy.sideId).filter((x): x is string => !!x && x !== me.id);
  const next = g.deal ? Rummy.sideId(g.players[g.deal.turn]) : null;
  const send = (ids: string[], title: string, text: (id: string) => string) =>
    notify(env, origin, ids, (p) => ({ title, body: text(p.id), url: `/p/${p.token}/rummy/${row.id}`, tag: `rummy-${row.id}` }), row.room_id);
  if (g.phase === "finished") return send(others, "Indian Rummy: game over", () => Rummy.describeEnd(g));
  if (g.results.length > was.deals) {
    return send(others, "Indian Rummy: deal over", (id) =>
      `${Rummy.describeDeal(g.results[g.results.length - 1], names)} ${id === next ? "The next hand is dealt and it's your turn." : "The next hand is dealt."}`);
  }
  if (next && next !== was.turn && next !== me.id) return send([next], "Your turn (Indian Rummy)", () => rummyLast(g) ?? "");
}
const rummyWas = (g: Rummy.RummyState) => ({ deals: g.results.length, turn: g.deal ? Rummy.sideId(g.players[g.deal.turn]) : null });

async function handleRummy(req: Request, env: Env, ctx: ExecutionContext, url: URL, me: Player): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  const origin = url.origin;

  if (path === "/api/rummy" && method === "POST") {
    const input = await body<{ playerIds?: string[]; cpus?: number; deals?: number; roomId?: string }>(req);
    const roomId = await requireRoomMember(env, input.roomId, me.id);
    const cpus = Number(input.cpus ?? 0);
    if (!Number.isInteger(cpus) || cpus < 0 || cpus > Rummy.MAX_CPUS) throw new HttpError(400, `There can be up to ${Rummy.MAX_CPUS} computer players.`);
    const ids = [...new Set([me.id, ...(Array.isArray(input.playerIds) ? input.playerIds : [])])];
    if (ids.length + cpus < 2 || ids.length + cpus > Rummy.MAX_PLAYERS) throw new HttpError(400, `Indian rummy is for 2 to ${Rummy.MAX_PLAYERS} players.`);
    const { results } = await env.DB.prepare(`SELECT id, name FROM players WHERE id IN (${ids.map(() => "?").join(",")})`)
      .bind(...ids).all<{ id: string; name: string }>();
    if (results.length !== ids.length) throw new HttpError(400, "Unknown player.");
    await requireAllInRoom(env, roomId, ids);
    const people = ids.map((id) => { const p = results.find((r) => r.id === id)!; return { id: p.id, name: p.name }; });
    const g = Rummy.createRummy([...people, ...Rummy.CPU_NAMES.slice(0, cpus).map((name) => ({ cpu: true as const, name }))], Number(input.deals), rng);
    Rummy.runCpus(g, rng);
    const id = randomId(8);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO games (id, state, version, status, created_by, created_at, updated_at, kind, room_id) VALUES (?, ?, 0, 'active', ?, ?, ?, 'rummy', ?)")
        .bind(id, JSON.stringify(g), me.id, now, now, roomId),
      ...people.map((p, seat) => env.DB.prepare("INSERT INTO game_players (game_id, player_id, seat) VALUES (?, ?, ?)").bind(id, p.id, seat)),
    ]);
    const first = g.players[g.deal!.turn];
    ctx.waitUntil(notify(env, origin, ids.slice(1), (p) => ({
      title: `New Indian Rummy game from ${me.name}`,
      body: `${g.players.length} players, ${g.deals} deal${g.deals === 1 ? "" : "s"}. ${Rummy.sideId(first) === p.id ? "It's your turn!" : `${first.name} is to play.`}`,
      url: `/p/${p.token}/rummy/${id}`,
      tag: `rummy-${id}`,
    }), roomId));
    return json({ id }, 201);
  }

  let m = /^\/api\/rummy\/([\w-]+)$/.exec(path);
  if (m && method === "GET") {
    let row = await loadGame(env, m[1]);
    await requireCanView(env, me, row);
    if (row.kind !== "rummy") throw new HttpError(404, "Game not found.");
    const g = JSON.parse(row.state) as Rummy.RummyState;
    if (Rummy.cpuToAct(g)) {
      // The computers had more to play than fits in one request, so whoever is looking moves them along.
      const was = rummyWas(g);
      Rummy.runCpus(g, rng);
      if (await saveRummy(env, row, g)) {
        ctx.waitUntil(notifyRummy(env, origin, row, g, was, me));
        return json({ ...Rummy.rummyViewFor(g, me.id, row.id, row.version + 1), roomTitle: await roomTitle(env, row.room_id) });
      }
      row = await loadGame(env, m[1]); // someone else's request got there first
    }
    const since = url.searchParams.get("since");
    if (since !== null && Number(since) === row.version) return json({ unchanged: true, version: row.version });
    return json({ ...Rummy.rummyViewFor(JSON.parse(row.state), me.id, row.id, row.version), roomTitle: await roomTitle(env, row.room_id) });
  }

  m = /^\/api\/rummy\/([\w-]+)\/action$/.exec(path);
  if (m && method === "POST") {
    const input = await body<{ version?: number; action?: string; card?: string }>(req);
    const row = await loadGame(env, m[1]);
    if (row.kind !== "rummy") throw new HttpError(404, "Game not found.");
    const g = JSON.parse(row.state) as Rummy.RummyState;
    const seat = Rummy.seatOf(g, me.id);
    if (seat === null) throw new HttpError(403, "You are not in this game.");
    if (input.version !== row.version) throw new HttpError(409, "The game changed since you loaded it. Refreshing...");
    const was = rummyWas(g);
    switch (input.action) {
      case "take": Rummy.take(g, seat); break;
      case "draw": Rummy.draw(g, seat, rng); break;
      case "discard": Rummy.discard(g, seat, input.card); break;
      case "declare": Rummy.declare(g, seat, input.card, rng); break;
      case "drop": Rummy.drop(g, seat, rng); break;
      case "leave": Rummy.leave(g, seat, rng); break;
      default: throw new HttpError(400, "Unknown action.");
    }
    Rummy.runCpus(g, rng);
    if (!(await saveRummy(env, row, g))) throw new HttpError(409, "The game changed at the same time. Please try again.");
    ctx.waitUntil(notifyRummy(env, origin, row, g, was, me));
    return json(Rummy.rummyViewFor(g, me.id, row.id, row.version + 1));
  }

  throw new HttpError(404, "Not found.");
}

/** Serves the app shell for personal links, pointing at a per-player manifest
 *  so "Add to Home Screen" opens straight into that person's link. */
async function serveShell(req: Request, env: Env, token: string): Promise<Response> {
  const res = await env.ASSETS.fetch(new URL("/index.html", req.url).toString());
  const title = (await titleForToken(env, token)).replace(/[<>&"]/g, "");
  return new HTMLRewriter()
    .on("link[rel=manifest]", {
      element(el) { el.setAttribute("href", `/api/manifest/${token}`); },
    })
    .on("title", { element(el) { el.setInnerContent(title); } })
    .on("head", {
      element(el) {
        // Used by WhatsApp and other apps for the link preview.
        el.append(`<meta property="og:title" content="${title}" /><meta property="og:description" content="You're invited to play word games, chess and more." />`, { html: true });
      },
    })
    .transform(new Response(res.body, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    }));
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith("/api/")) return await handleApi(req, env, ctx, url);
      const p = /^\/p\/([\w-]+)(\/.*)?$/.exec(url.pathname);
      if (p) return await serveShell(req, env, p[1]);
      return env.ASSETS.fetch(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      if (e instanceof MoveError || e instanceof ChessError || e instanceof Go.GoError || e instanceof Sea.SeaError || e instanceof Poker.PokerError || e instanceof Gin.GinError || e instanceof Rummy.RummyError) return json({ error: e.message }, 422);
      console.error(e);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
