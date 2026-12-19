import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";

/**
 * After the build, writes the list of files the service worker should save for
 * offline use into dist/sw.js, with a version that changes whenever any file does.
 */
function offlinePrecache(): Plugin {
  return {
    name: "offline-precache",
    apply: "build",
    closeBundle() {
      const dist = join(process.cwd(), "dist");
      const skip = new Set(["sw.js", "_headers"]);
      const keepTxt = new Set(["words-v1.txt"]); // the word list, for offline Word Battles
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else if (!skip.has(name) && !name.endsWith(".map") && (!name.endsWith(".txt") || keepTxt.has(name))) files.push("/" + relative(dist, full).split("\\").join("/"));
        }
      };
      walk(dist);
      files.sort();
      const hash = createHash("sha256");
      for (const f of files) hash.update(f).update(readFileSync(join(dist, f)));
      const version = hash.digest("hex").slice(0, 12);
      const swPath = join(dist, "sw.js");
      const sw = readFileSync(swPath, "utf8").replace(
        /self\.__PRECACHE__ = \{[^}]*\};/,
        `self.__PRECACHE__ = ${JSON.stringify({ version, files })};`,
      );
      writeFileSync(swPath, sw);
    },
  };
}

export default defineConfig({
  plugins: [preact(), offlinePrecache()],
  publicDir: "public",
  build: { outDir: "dist", emptyOutDir: true, target: "es2020" },
});
