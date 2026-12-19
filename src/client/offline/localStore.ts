/**
 * A tiny list-of-games store in localStorage, used by the offline games.
 * Everything stays on this device.
 */
export interface Stored { id: string; createdAt: number; updatedAt: number }

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

const browserKV: KV = {
  getItem: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage full or blocked */ } },
};

export function makeStore<T extends Stored>(key: string) {
  let kv: KV = browserKV;
  const list = (): T[] => {
    try {
      const raw = kv.getItem(key);
      const games = raw ? (JSON.parse(raw) as T[]) : [];
      return games.sort((a, b) => b.updatedAt - a.updatedAt);
    } catch {
      return [];
    }
  };
  const writeAll = (games: T[]) => kv.setItem(key, JSON.stringify(games));
  return {
    list,
    get: (id: string): T | null => list().find((g) => g.id === id) ?? null,
    save: (g: T) => { g.updatedAt = Date.now(); writeAll([g, ...list().filter((x) => x.id !== g.id)]); },
    remove: (id: string) => writeAll(list().filter((x) => x.id !== id)),
    /** For tests. */
    useKV: (s: KV) => { kv = s; },
  };
}

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function when(ts: number) {
  const d = new Date(ts);
  return d.toLocaleDateString([], { day: "numeric", month: "short" }) + ", " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
