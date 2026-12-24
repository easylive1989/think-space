// Checks a built trial site (build-site.mjs) before it is deployed: within Cloudflare Pages' limits, its Service
// Worker the trial's (not the site's one that lets go, web/public/sw.js) and small enough to start quickly.
//   node trial/scripts/check-site.mjs [<dir>]   (default trial/dist/site)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** Cloudflare Pages: 25 MiB a file, 20,000 files */
export const PAGES_FILE_MAX = 25 * 1024 * 1024;
export const PAGES_FILES_MAX = 20_000;
/** the Service Worker is read before the first answer: kept under this */
export const WORKER_MAX = 2 * 1024 * 1024;
const NEEDED = ["index.html", "sw.js", "sqlite3.wasm", "_headers"];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

/** what is wrong with the site in `dir`; empty when nothing is */
export function checkSite(dir) {
  const problems = [];
  const all = [...files(dir)];
  for (const need of NEEDED) if (!all.some((f) => relative(dir, f) === need)) problems.push(`${need} is missing`);
  if (all.length > PAGES_FILES_MAX) problems.push(`${all.length} files (Pages takes ${PAGES_FILES_MAX})`);
  for (const f of all) {
    const size = statSync(f).size;
    if (size > PAGES_FILE_MAX) problems.push(`${relative(dir, f)} is ${size} bytes (Pages takes ${PAGES_FILE_MAX})`);
  }
  const sw = all.find((f) => relative(dir, f) === "sw.js");
  if (sw) {
    const size = statSync(sw).size;
    if (size > WORKER_MAX) problems.push(`sw.js is ${size} bytes (at most ${WORKER_MAX})`);
    if (!readFileSync(sw, "utf8").includes("/api/trial/build")) problems.push("sw.js is not the trial's Service Worker");
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2] ?? fileURLToPath(new URL("../dist/site", import.meta.url));
  const problems = checkSite(dir);
  for (const p of problems) console.error(p);
  if (problems.length > 0) process.exit(1);
  console.log(`${dir}: ok`);
}
