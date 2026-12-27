import { useEffect, useState } from "preact/hooks";

/** Opened from a one-time link: set up a private room, or replace the owner's lost link. */
export function JoinPage({ code }: { code: string }) {
  const [kind, setKind] = useState<"setup" | "relink" | null>(null);
  const [name, setName] = useState("");
  const [roomName, setRoomName] = useState("");
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The link is shown once, so keep it on this device in case the page is refreshed before it's saved.
  const saved = `swb-join-${code}`;
  const [done, setDone] = useState<{ link: string; room: string } | null>(() => {
    try { return JSON.parse(localStorage.getItem(saved) ?? "null"); } catch { return null; }
  });
  const [copied, setCopied] = useState(false);

  const call = async <T,>(init?: RequestInit): Promise<T> => {
    const res = await fetch(`/api/join/${code}`, init).catch(() => { throw new Error("No internet connection. Please try again."); });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error ?? "Something went wrong. Please try again.");
    return data as T;
  };
  useEffect(() => { if (!done) call<{ kind: "setup" | "relink" }>().then((r) => setKind(r.kind)).catch((e) => setError((e as Error).message)); }, [code]);

  const suggested = name.trim() ? `${name.trim()}'s Game Room`.slice(0, 30) : "";
  const room = edited ? roomName : suggested;
  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const r = await call<{ link: string; room: string }>({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, roomName: room }) });
      try { localStorage.setItem(saved, JSON.stringify(r)); } catch { /* ignore */ }
      setDone(r);
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  };

  if (done) {
    return (
      <div class="page">
        <h1 class="title">{done.room} is ready</h1>
        <section class="card">
          <h2>Save your personal link first</h2>
          <p>This link is how you get in, and it's shown only on this page. Keep it somewhere safe and don't share it: anyone who has it can play as you.</p>
          <input class="link-field" readOnly value={done.link} aria-label="Your personal link" onFocus={(e) => (e.target as HTMLInputElement).select()} />
          <button class="btn wide" onClick={() => navigator.clipboard?.writeText(done.link).then(() => setCopied(true)).catch(() => {})}>{copied ? "Copied" : "Copy my link"}</button>
          <a class="btn primary wide" href={done.link} onClick={() => { if (copied) try { localStorage.removeItem(saved); } catch { /* ignore */ } }}>Open my game room</a>
        </section>
        <p class="muted">Next: add it to your home screen, then tap <b>Manage</b> to invite your family and friends. Each person gets their own link.</p>
      </div>
    );
  }
  return (
    <div class="page">
      <h1 class="title">{kind === "relink" ? "Get a new personal link" : "Set up your game room"}</h1>
      {error && <p class="error-box">{error}</p>}
      {!kind && !error && <p class="muted">Checking your link...</p>}
      {kind === "setup" && (
        <form class="card" onSubmit={submit}>
          <p>Your own private place to play word games, chess, Go, Sea Battle, gin rummy, Indian rummy and poker with the people you invite.</p>
          <label class="field">Your name
            <input value={name} maxLength={30} autoComplete="given-name" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </label>
          <label class="field">Name of your room
            <input value={room} maxLength={30} onInput={(e) => { setEdited(true); setRoomName((e.target as HTMLInputElement).value); }} />
          </label>
          <p class="muted small">You can change the room's name later. People you invite will see both names.</p>
          <p class="muted small"><b>Who can see what:</b> the person who sent you this link can't see your room, players or games in the app. They do run the site and its database, so this rests on trust, as with any website.</p>
          <button class="btn primary wide" disabled={busy || !name.trim() || !room.trim()}>Create my room</button>
        </form>
      )}
      {kind === "relink" && (
        <form class="card" onSubmit={submit}>
          <p>You'll get a new personal link for your room. Your old link will stop working straight away. Your games and players stay as they are.</p>
          <button class="btn primary wide" disabled={busy}>Give me a new link</button>
        </form>
      )}
    </div>
  );
}
