import type { Variant } from "../shared/constants";
import type { HandRecord, PokerView } from "../shared/poker";
import type { CardPlay, GameView, PlacedTile } from "../shared/engine";
import type { ChessView, Color } from "../shared/chess";
import type { GoColor, GoView } from "../shared/go";
import type { Card, GinView } from "../shared/gin";
import type { RummyView } from "../shared/rummy";
import type { SeaCpu, SeaView, Ship } from "../shared/seabattle";

export interface GameSummary {
  kind: "words";
  variant?: Variant;
  id: string;
  status: "active" | "finished";
  updatedAt: number;
  players: { id: string; name: string; score: number; resigned: boolean }[];
  turn: number;
  myTurn: boolean;
  lastMove: string | null;
  winners: number[];
  bagCount: number;
}

export interface ChessSummary {
  kind: "chess";
  id: string;
  status: "active" | "finished";
  updatedAt: number;
  opponent: string;
  myColor: Color | null;
  myTurn: boolean;
  turnName: string;
  cpuTurn: boolean;
  moveNumber: number;
  lastMove: string | null;
  result: string | null;
  endText: string | null;
  pending: "draw" | "takeback" | null;
}

export interface GoSummary {
  kind: "go";
  id: string;
  status: "active" | "finished";
  updatedAt: number;
  opponent: string;
  myColor: GoColor | null;
  size: number;
  phase: "play" | "scoring" | "finished";
  myTurn: boolean;
  turnName: string;
  moveNumber: number;
  lastMove: string | null;
  winnerIsMe: boolean | null;
  endText: string | null;
  pending: "takeback" | null;
}

export type GoAction =
  | "play" | "pass" | "resign" | "takeback" | "accept-takeback" | "decline-takeback"
  | "toggle-dead" | "accept-score" | "resume";

export interface SeaSummary {
  kind: "sea";
  id: string;
  status: "active" | "finished";
  updatedAt: number;
  opponent: string;
  vsCpu: boolean;
  size: number;
  phase: "setup" | "battle" | "finished";
  myTurn: boolean;
  turnName: string;
  myShips: number | null;
  theirShips: number | null;
  lastMove: string | null;
  winnerIsMe: boolean | null;
  endText: string | null;
}

export interface GinSummary {
  kind: "gin";
  id: string;
  status: "active" | "finished";
  updatedAt: number;
  opponent: string;
  dealNo: number;
  myTurn: boolean;
  turnName: string;
  myScore: number;
  theirScore: number;
  lastMove: string | null;
  winnerIsMe: boolean | null;
  endText: string | null;
}

export interface RummySummary {
  kind: "rummy";
  id: string;
  status: "active" | "finished";
  updatedAt: number;
  others: string[];
  dealNo: number;
  deals: number;
  myTurn: boolean;
  left: boolean;
  turnName: string;
  scores: { name: string; score: number }[];
  lastMove: string | null;
  winnerIsMe: boolean | null;
  endText: string | null;
}

export type AnySummary = (GameSummary | ChessSummary | GoSummary | SeaSummary | GinSummary | RummySummary) & { unreadChat?: number };

export interface LiveTry { playerId: string; name: string; tiles: { r: number; c: number; l: string; b?: boolean }[]; at: number }

export interface ChatMessage { id: number; playerId: string; name: string; body: string; at: number }

export interface WatchSummary {
  id: string;
  kind: "words" | "chess" | "go" | "sea" | "gin" | "rummy";
  variant?: Variant;
  title: string;
  status: "active" | "finished";
  turnName: string;
  scores?: { name: string; score: number }[];
  lastMove: string | null;
  endText: string | null;
  updatedAt: number;
}

export interface MeResponse {
  me: { id: string; name: string };
  family: { id: string; name: string }[];
  games: AnySummary[];
  familyGames?: WatchSummary[];
  poker?: { seated: string[]; playing: boolean; myTurn: boolean } | null;
  room: { id: string; name: string; title: string; isOwner: boolean };
  rooms: { id: string; name: string; title: string; isOwner: boolean; turns: number }[];
}

export interface ManagedRoom { id: string; name: string; poker: boolean; private: boolean; linkReplacedAt: number | null }
export interface RoomMember { id: string; name: string; isOwner: boolean; link: string | null }

export type ChessAction =
  | "move" | "cpu-move" | "resign" | "offer-draw" | "accept-draw" | "decline-draw"
  | "takeback" | "accept-takeback" | "decline-takeback";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export class Api {
  /** The room the person is currently looking at; new games are created in it. */
  room: string | null = null;
  constructor(private token: string) {}

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(path, {
        ...init,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
      });
    } catch {
      throw new ApiError(0, "No internet connection. Please try again.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Error ${res.status}`);
    return data as T;
  }

  me(room?: string | null) {
    return this.req<MeResponse>(`/api/me${room ? `?room=${encodeURIComponent(room)}` : ""}`);
  }
  manageRoom(roomId: string) {
    return this.req<{ room: ManagedRoom; members: RoomMember[] }>(`/api/rooms/${roomId}/manage`);
  }
  addRoomMember(roomId: string, name: string) {
    return this.req<{ player: { id: string; name: string; link: string } }>(`/api/rooms/${roomId}/members`, { method: "POST", body: JSON.stringify({ name }) });
  }
  removeRoomMember(roomId: string, playerId: string) {
    return this.req<{ ok: true }>(`/api/rooms/${roomId}/members/${playerId}`, { method: "DELETE" });
  }
  renameRoom(roomId: string, name: string) {
    return this.req<{ ok: true }>(`/api/rooms/${roomId}`, { method: "POST", body: JSON.stringify({ name }) });
  }
  setRoomPoker(roomId: string, poker: boolean) {
    return this.req<{ ok: true }>(`/api/rooms/${roomId}`, { method: "POST", body: JSON.stringify({ poker }) });
  }
  poker(roomId: string, since?: number) {
    return this.req<(PokerView & { roomTitle?: string }) | { unchanged: true; version: number }>(
      `/api/poker/${roomId}${since !== undefined ? `?since=${since}` : ""}`,
    );
  }
  pokerDo(roomId: string, action: string, extra: { seq?: number; to?: number; amount?: number; afterHand?: number; id?: string } = {}) {
    return this.req<PokerView>(`/api/poker/${roomId}`, { method: "POST", body: JSON.stringify({ do: action, ...extra }) });
  }
  pokerHistory(roomId: string) {
    return this.req<{ hands: HandRecord[] }>(`/api/poker/${roomId}/history`);
  }
  game(id: string, since?: number) {
    return this.req<GameView | { unchanged: true; version: number }>(
      `/api/games/${id}${since !== undefined ? `?since=${since}` : ""}`,
    );
  }
  createGame(playerIds: string[], variant: Variant = "standard", liveTries = true) {
    return this.req<{ id: string }>("/api/games", { method: "POST", body: JSON.stringify({ playerIds, variant, liveTries, roomId: this.room }) });
  }
  setLiveTries(gameId: string, on: boolean) {
    return this.req<GameView>(`/api/games/${gameId}/live-tries`, { method: "POST", body: JSON.stringify({ on }) });
  }
  move(id: string, version: number, action: "play" | "pass" | "exchange" | "resign" | "card",
    extra: { tiles?: PlacedTile[]; letters?: string[]; play?: CardPlay } = {}) {
    return this.req<GameView>(`/api/games/${id}/move`, {
      method: "POST", body: JSON.stringify({ version, action, ...extra }),
    });
  }
  createGin(opts: { opponentId?: string; cpu?: boolean }) {
    return this.req<{ id: string }>("/api/gin", { method: "POST", body: JSON.stringify({ ...opts, roomId: this.room }) });
  }
  gin(id: string, since?: number) {
    return this.req<GinView | { unchanged: true; version: number }>(`/api/gin/${id}${since !== undefined ? `?since=${since}` : ""}`);
  }
  ginAction(id: string, version: number, action: string, card?: Card) {
    return this.req<GinView>(`/api/gin/${id}/action`, { method: "POST", body: JSON.stringify({ version, action, card }) });
  }
  createRummy(opts: { playerIds: string[]; cpus: number; deals: number }) {
    return this.req<{ id: string }>("/api/rummy", { method: "POST", body: JSON.stringify({ ...opts, roomId: this.room }) });
  }
  rummy(id: string, since?: number) {
    return this.req<RummyView | { unchanged: true; version: number }>(`/api/rummy/${id}${since !== undefined ? `?since=${since}` : ""}`);
  }
  rummyAction(id: string, version: number, action: string, card?: string) {
    return this.req<RummyView>(`/api/rummy/${id}/action`, { method: "POST", body: JSON.stringify({ version, action, card }) });
  }
  createChess(opts: { opponentId?: string; cpuLevel?: number; color: "w" | "b" | "random" }) {
    return this.req<{ id: string }>("/api/chess", { method: "POST", body: JSON.stringify({ ...opts, roomId: this.room }) });
  }
  chess(id: string, since?: number) {
    return this.req<ChessView | { unchanged: true; version: number }>(
      `/api/chess/${id}${since !== undefined ? `?since=${since}` : ""}`,
    );
  }
  chessAction(id: string, version: number, action: ChessAction, uci?: string) {
    return this.req<ChessView>(`/api/chess/${id}/action`, {
      method: "POST", body: JSON.stringify({ version, action, uci }),
    });
  }
  createGo(opts: { opponentId: string; size: number; handicap: number; color: "b" | "w" | "random" }) {
    return this.req<{ id: string }>("/api/go", { method: "POST", body: JSON.stringify({ ...opts, roomId: this.room }) });
  }
  go(id: string, since?: number) {
    return this.req<GoView | { unchanged: true; version: number }>(`/api/go/${id}${since !== undefined ? `?since=${since}` : ""}`);
  }
  goAction(id: string, version: number, action: GoAction, point?: number) {
    return this.req<GoView>(`/api/go/${id}/action`, { method: "POST", body: JSON.stringify({ version, action, point }) });
  }
  createSea(opts: { opponentId?: string; cpu?: SeaCpu; size: number }) {
    return this.req<{ id: string }>("/api/sea", { method: "POST", body: JSON.stringify({ ...opts, roomId: this.room }) });
  }
  sea(id: string, since?: number) {
    return this.req<SeaView | { unchanged: true; version: number }>(`/api/sea/${id}${since !== undefined ? `?since=${since}` : ""}`);
  }
  seaAction(id: string, version: number, action: "place" | "fire" | "resign", extra: { fleet?: Ship[]; points?: number[] } = {}) {
    return this.req<SeaView>(`/api/sea/${id}/action`, { method: "POST", body: JSON.stringify({ version, action, ...extra }) });
  }
  drafts(gameId: string) {
    return this.req<{ drafts: LiveTry[] }>(`/api/games/${gameId}/drafts`);
  }
  saveDraft(gameId: string, tiles: { r: number; c: number; l: string; b?: boolean }[], keepalive = false) {
    return this.req<{ ok: true }>(`/api/games/${gameId}/draft`, { method: "POST", body: JSON.stringify({ tiles }), keepalive });
  }
  chatMessages(gameId: string, after = 0) {
    return this.req<{ messages: ChatMessage[]; lastReadId: number }>(`/api/games/${gameId}/chat?after=${after}`);
  }
  sendChat(gameId: string, text: string) {
    return this.req<{ message: ChatMessage }>(`/api/games/${gameId}/chat`, { method: "POST", body: JSON.stringify({ text }) });
  }
  markChatRead(gameId: string, lastId: number) {
    return this.req<{ ok: true }>(`/api/games/${gameId}/chat/read`, { method: "POST", body: JSON.stringify({ lastId }) });
  }
  subscribe(sub: PushSubscriptionJSON) {
    return this.req<{ ok: true }>("/api/push/subscribe", { method: "POST", body: JSON.stringify(sub) });
  }
  testPush() { return this.req<{ ok: true }>("/api/push/test", { method: "POST" }); }
}

export async function adminFetch<T>(key: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "x-admin-key": key, ...(init.body ? { "content-type": "application/json" } : {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Error ${res.status}`);
  return data as T;
}
