import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, type RunningServer } from "../../server/src/boot";
import { main } from "../src/main";
import type { Translator } from "../../server/src/application/translator";

export const TOKEN = "t".repeat(48);
export const PASSWORD = "correct horse battery";

export async function startTestServer(opts: { translator?: Translator } = {}): Promise<{ server: RunningServer; url: string; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "think-cli-"));
  const server = await startServer({
    config: {
      port: 0, dbPath: join(dir, "think.db"), filesDir: join(dir, "files"), ownerPassword: PASSWORD,
      sessionSecret: "s".repeat(32), cookieSecure: false, trustProxy: false, webDist: null, apiToken: TOKEN,
      importAllowPrivate: true, anthropicBaseUrl: null, groqBaseUrl: null, openaiBaseUrl: null, cloudflareBaseUrl: null, backup: null, litestreamConfig: null, primaryHosts: [], google: null, googleBaseUrl: null, litestreamAccountConfig: null, ownerEmail: null, quotaBytes: null,
    },
    log: () => {},
    ...(opts.translator ? { translator: opts.translator } : {}),
  });
  return { server, url: `http://127.0.0.1:${server.port}`, dir };
}

export interface Run { code: number; stdout: string; stderr: string; json: any }

/** runs `think <args>` in-process against `url`, with a config file in its own temp dir */
export async function think(url: string, args: string[], opts: { token?: string; stdin?: string; fetch?: typeof fetch; env?: Record<string, string> } = {}): Promise<Run> {
  let stdout = "";
  let stderr = "";
  const code = await main(args, {
    // (THINK_YES: these tests write at once, as with --yes; cli-proposals.test.ts is about the proposals)
    env: { THINK_URL: url, THINK_TOKEN: opts.token ?? TOKEN, THINK_YES: "1", THINK_CONFIG: join(mkdtempSync(join(tmpdir(), "think-cfg-")), "config.json"), ...opts.env },
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
    readStdin: async () => opts.stdin ?? "",
    fetch: opts.fetch ?? fetch,
  });
  let json: any = null;
  try { json = JSON.parse(stdout); } catch { /* help text */ }
  return { code, stdout, stderr, json };
}
