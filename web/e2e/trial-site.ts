// The trial's site for the e2e (scenario trial): built once with its Service Worker working on localhost, served as
// Cloudflare Pages would: files with _headers' headers, and the page (status 200) for any other path, /api/* too.
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { buildTrialSite } from "../../trial/scripts/build-site.mjs";
import type { TrialFeeds } from "../../trial/src/feeds";

/** puts a trial-feeds.json on the site, as the daily job would */
export const writeTrialFeeds = (dir: string, file: TrialFeeds) => writeFileSync(join(dir, "trial-feeds.json"), JSON.stringify(file));

let built: Promise<string> | undefined;
/** the site, built once a run (TRIAL_HOSTS localhost, 127.0.0.1) */
export const trialSite = () => (built ??= buildTrialSite({
  outDir: mkdtempSync(join(tmpdir(), "think-trial-site-")), hosts: ["localhost", "127.0.0.1"], release: "e2e",
}));

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".woff2": "font/woff2", ".txt": "text/plain",
};

/** _headers' rules: [path pattern, header lines] */
function headerRules(dir: string): [RegExp, [string, string][]][] {
  const rules: [RegExp, [string, string][]][] = [];
  for (const line of readFileSync(join(dir, "_headers"), "utf8").split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) rules.push([new RegExp(`^${line.replace(/\*/g, ".*")}$`), []]);
    else {
      const at = line.indexOf(":");
      rules.at(-1)![1].push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
    }
  }
  return rules;
}

export interface TrialServer { url: string; requests: string[]; close(): Promise<void> }

/** serves the built site on a free port; `requests` is every path asked for */
export async function serveTrial(dir: string, port = 0): Promise<TrialServer> {
  const rules = headerRules(dir);
  const requests: string[] = [];
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    requests.push(`${req.method} ${path}`);
    for (const [re, headers] of rules) if (re.test(path)) for (const [k, v] of headers) res.setHeader(k, v);
    // Pages has no API: the Service Worker answers /api/*, or the page does (as for any path it has no file for)
    let file = join(dir, normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, ""));
    if (!file.startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) file = join(dir, "index.html");
    res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
  const { port: at } = server.address() as { port: number };
  return {
    url: `http://localhost:${at}`, requests,
    close: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}
