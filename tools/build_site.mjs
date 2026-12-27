// Build exact GitHub Pages artifact with an immutable cache version per commit.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";

export function stampWorker(source, commit) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("Invalid build commit SHA");
  const marker = 'const VERSION = "dev";';
  if (source.split(marker).length !== 2) throw new Error("Missing or repeated service worker version marker");
  return source.replace(marker, 'const VERSION = "' + commit + '";');
}

export function buildSite(root, dest, commit) {
  mkdirSync(dest); // refuse to mix files from previous builds
  for (const name of ["index.html", "manifest.webmanifest", "assets", "data"]) {
    cpSync(join(root, name), join(dest, name), { recursive: true });
  }
  writeFileSync(join(dest, "sw.js"), stampWorker(readFileSync(join(root, "sw.js"), "utf8"), commit));
  writeFileSync(join(dest, ".nojekyll"), "");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== sha) throw new Error("Checkout differs from build commit");
  buildSite(root, join(root, "_site"), sha);
}
