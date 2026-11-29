import { useEffect, useState } from "preact/hooks";
import { adminFetch } from "./api";

interface AdminPlayer { id: string; name: string; token: string; link: string; rooms: string[] }
interface AdminRoom { id: string; name: string; ownerId: string | null; members: { id: string; name: string }[]; activeGames: number }
const KEY = "swb-admin-key";

function readKey(): string {
  try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; }
}

export function AdminPage() {
  const [key, setKey] = useState(readKey);
  const [entered, setEntered] = useState(readKey);
  const [players, setPlayers] = useState<AdminPlayer[] | null>(null);
  const [rooms, setRooms] = useState<AdminRoom[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [newRoomFor, setNewRoomFor] = useState("family");
  const [roomName, setRoomName] = useState("");
  const [roomOwner, setRoomOwner] = useState("");

  const load = async (k: string) => {
    try {
      const [p, r] = await Promise.all([
        adminFetch<{ players: AdminPlayer[] }>(k, "/api/admin/players"),
        adminFetch<{ rooms: AdminRoom[] }>(k, "/api/admin/rooms"),
      ]);
      setPlayers(p.players);
      setRooms(r.rooms);
      setError(null);
      try { localStorage.setItem(KEY, k); } catch { /* ignore */ }
    } catch (e) {
      setPlayers(null);
      setError((e as Error).message);
    }
  };

  useEffect(() => { if (key) load(key); }, [key]);

  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); setError(null); await load(key); } catch (err) { setError((err as Error).message); }
  };
  const post = (path: string, data?: unknown) =>
    adminFetch(key, path, { method: "POST", ...(data ? { body: JSON.stringify(data) } : {}) });

  const roomName_ = (id: string) => rooms.find((r) => r.id === id)?.name ?? id;
  const ownerName = (r: AdminRoom) => players?.find((p) => p.id === r.ownerId)?.name ?? "nobody";

  return (
    <div class="page">
      <h1 class="title">Rooms, players &amp; links</h1>
      {!players && (
        <form class="card" onSubmit={(e) => { e.preventDefault(); setKey(entered); }}>
          <label class="field">Admin key
            <input type="password" value={entered} onInput={(e) => setEntered((e.target as HTMLInputElement).value)} autoComplete="current-password" />
          </label>
          <button class="btn primary">Open</button>
        </form>
      )}
      {error && <p class="msg error">{error}</p>}
      {players && (
        <>
          <h2 class="section-title">Rooms</h2>
          <ul class="admin-list">
            {rooms.map((r) => {
              const outside = players.filter((p) => !r.members.some((m) => m.id === p.id));
              return (
                <li key={r.id} class="card">
                  <div class="admin-name">{r.name}</div>
                  <p class="muted small">Owner: <b>{ownerName(r)}</b> &middot; {r.members.length} member{r.members.length === 1 ? "" : "s"} &middot; {r.activeGames} active game{r.activeGames === 1 ? "" : "s"}</p>
                  <div class="chips-row">
                    {r.members.map((m) => (
                      <span key={m.id} class="member-chip">
                        {m.name}{m.id === r.ownerId ? " (owner)" : ""}
                        {m.id !== r.ownerId && (
                          <button class="x" aria-label={`Remove ${m.name} from ${r.name}`} onClick={() => {
                            if (confirm(`Remove ${m.name} from ${r.name}? They'll leave their games in this room.`)) {
                              run(() => adminFetch(key, `/api/admin/rooms/${r.id}/members/${m.id}`, { method: "DELETE" }));
                            }
                          }}>&times;</button>
                        )}
                      </span>
                    ))}
                  </div>
                  <div class="row">
                    {outside.length > 0 && (
                      <select aria-label="Add an existing player" onChange={(e) => {
                        const v = (e.target as HTMLSelectElement).value;
                        if (v) run(() => post(`/api/admin/rooms/${r.id}/members`, { playerId: v }));
                        (e.target as HTMLSelectElement).value = "";
                      }}>
                        <option value="">Add existing player...</option>
                        {outside.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    )}
                    <select aria-label="Change owner" value={r.ownerId ?? ""} onChange={(e) => {
                      const v = (e.target as HTMLSelectElement).value;
                      if (v && v !== r.ownerId) run(() => post(`/api/admin/rooms/${r.id}`, { ownerId: v }));
                    }}>
                      {r.members.map((m) => <option key={m.id} value={m.id}>Owner: {m.name}</option>)}
                    </select>
                    <button class="btn" onClick={() => {
                      const n = prompt("New name for this room:", r.name);
                      if (n && n.trim()) run(() => post(`/api/admin/rooms/${r.id}`, { name: n }));
                    }}>Rename</button>
                  </div>
                </li>
              );
            })}
          </ul>

          <section class="card">
            <h2>Create a room</h2>
            <form class="row" onSubmit={(e) => {
              e.preventDefault();
              run(async () => { await post("/api/admin/rooms", { name: roomName, ownerId: roomOwner }); setRoomName(""); setRoomOwner(""); });
            }}>
              <input placeholder="Room name, e.g. Viji's Friends" value={roomName} maxLength={30}
                onInput={(e) => setRoomName((e.target as HTMLInputElement).value)} />
              <select aria-label="Owner" value={roomOwner} onChange={(e) => setRoomOwner((e.target as HTMLSelectElement).value)}>
                <option value="">Owner...</option>
                {players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button class="btn primary" disabled={!roomName.trim() || !roomOwner}>Create</button>
            </form>
            <p class="muted small">The owner can then add their own friends from their home screen (Manage room).</p>
          </section>

          <h2 class="section-title">Players</h2>
          <section class="card">
            <h2>Add a player</h2>
            <form class="row" onSubmit={(e) => {
              e.preventDefault();
              run(async () => { await post("/api/admin/players", { name, roomId: newRoomFor }); setName(""); });
            }}>
              <input placeholder="Name" value={name} maxLength={30}
                onInput={(e) => setName((e.target as HTMLInputElement).value)} />
              <select aria-label="Room" value={newRoomFor} onChange={(e) => setNewRoomFor((e.target as HTMLSelectElement).value)}>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <button class="btn primary" disabled={!name.trim()}>Add</button>
            </form>
          </section>
          <ul class="admin-list">
            {players.map((p) => {
              // Friends' rooms are named after their owner; only Family uses the Sarathys name.
              const firstRoom = p.rooms.includes("family") ? null : rooms.find((r) => r.id === p.rooms[0]);
              const owner = firstRoom ? players.find((x) => x.id === firstRoom.ownerId)?.name : null;
              const site = firstRoom ? (owner ? `${owner}'s Game Room` : "Game Room") : "Sarathys' Game Room";
              const msg = `Hi ${p.name}! Here is your personal link for ${site}:\n${p.link}\n\nOpen it, then add it to your home screen. Please don't share this link.`;
              return (
                <li key={p.id} class="card">
                  <div class="admin-name">{p.name}</div>
                  <p class="muted small">Rooms: {p.rooms.length ? p.rooms.map(roomName_).join(", ") : "none"}</p>
                  <input class="link-field" readOnly value={p.link} onFocus={(e) => (e.target as HTMLInputElement).select()} />
                  <div class="row">
                    <button class="btn" onClick={() => navigator.clipboard?.writeText(p.link)}>Copy link</button>
                    <a class="btn" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                    <a class="btn" href={p.link}>Open as {p.name}</a>
                    <button class="btn" onClick={() => {
                      if (confirm(`Make a new link for ${p.name}? The old link will stop working.`)) {
                        run(() => post(`/api/admin/players/${p.id}/reset-link`));
                      }
                    }}>New link</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
