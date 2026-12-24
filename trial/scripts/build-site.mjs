// Builds the whole trial site (try.thinkspace.page): web's trial build (vite --mode trial), the Service Worker and
// SQLite's wasm beside it, and Cloudflare Pages' _headers. Out: trial/dist/site (TRIAL_SITE_DIR to change it).
// TRIAL_HOSTS: the hosts its Service Worker works on (default try.thinkspace.page); TRIAL_BUILD: the release's name;
// TRIAL_FEEDS_FILE: the fixed RSS's entries (scripts/feeds-file.ts writes it) to put beside it as trial-feeds.json.
import { execFileSync } from "node:child_process";
import { copyFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { CONTENT_SECURITY_POLICY, REFERRER_POLICY } from "../../shared/src/csp.ts";
import { trialHostsFrom } from "../src/hosts.ts";
import { buildTrialWorker } from "./build.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const web = join(root, "../web");

/** the headers of every file: the production site's policy, no indexing; the worker and the page are never kept stale */
export const HEADERS = [
  "/*",
  `  Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`,
  `  Referrer-Policy: ${REFERRER_POLICY}`,
  "  X-Content-Type-Options: nosniff",
  "  X-Robots-Tag: noindex",
  "/sw.js",
  "  Cache-Control: no-cache",
  "/index.html",
  "  Cache-Control: no-cache",
  "/",
  "  Cache-Control: no-cache",
  "/trial-feeds.json",
  "  Cache-Control: no-cache",
  "/assets/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "",
].join("\n");

export async function buildTrialSite({
  outDir = resolve(process.env.TRIAL_SITE_DIR ?? join(root, "dist/site")),
  hosts = trialHostsFrom(process.env.TRIAL_HOSTS),
  release = process.env.TRIAL_BUILD ?? "dev",
  feeds = process.env.TRIAL_FEEDS_FILE,
} = {}) {
  execFileSync("npx", ["vite", "build", "--mode", "trial", "--logLevel", "warn", "--outDir", outDir, "--emptyOutDir"], {
    cwd: web, stdio: "inherit", env: { ...process.env, VITE_TRIAL_BUILD: release },
  });
  await buildTrialWorker({ outDir, hosts, release });
  await writeFile(join(outDir, "_headers"), HEADERS);
  if (feeds) await copyFile(feeds, join(outDir, "trial-feeds.json"));
  return outDir;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(`built ${await buildTrialSite()}`);
}
