/** Fetches a file, waiting and trying again when the host is briefly unavailable. */
export async function download(url, tries = 5) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (i >= tries) throw new Error(`${url}: ${e.message}`);
      console.warn(`${url}: ${e.message}. Trying again (${i} of ${tries - 1}).`);
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
}
