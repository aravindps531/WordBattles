import { useEffect, useState } from "preact/hooks";

const CHECK_MS = 10 * 60_000;
const scriptIn = (html: string) => /\/assets\/index-[\w-]+\.js/.exec(html)?.[0] ?? null;
const running = () => scriptIn(document.querySelector('script[src*="/assets/index-"]')?.getAttribute("src") ?? "");

/**
 * An app opened from the home screen can be resumed from memory for days, still running old code.
 * Whenever it comes back into view, compare it with what the site now serves. The home page simply
 * reloads; inside a game a bar offers it, so tiles being placed or a bet being sized aren't lost.
 */
export function UpdateBar() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const mine = running();
    if (!mine) return; // development build
    let last = 0;
    const check = async (returning: boolean) => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5000) return;
      last = Date.now();
      try {
        const res = await fetch("/", { cache: "no-store" });
        const latest = res.ok ? scriptIn(await res.text()) : null;
        if (!latest || latest === mine) return;
        const home = /^\/p\/[\w-]+\/?$/.test(location.pathname) && !document.querySelector(".modal");
        if (returning && home && sessionStorage.getItem("swb-updated-to") !== latest) {
          sessionStorage.setItem("swb-updated-to", latest); // never reload twice for the same version
          location.reload();
        } else setReady(true);
      } catch { /* offline: carry on with this copy */ }
    };
    const back = () => check(true);
    const t = setInterval(() => check(false), CHECK_MS);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", back); window.removeEventListener("pageshow", back); };
  }, []);
  if (!ready) return null;
  return <button class="update-bar" onClick={() => location.reload()}>A new version is ready. <u>Tap to update</u></button>;
}
