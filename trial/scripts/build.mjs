// Builds the trial's Service Worker: dist/sw.js and dist/sqlite3.wasm (the page's own files are web's trial build).
// TRIAL_HOSTS: the hosts it works on, comma separated (default try.thinkspace.page); TRIAL_BUILD: the release's name.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { trialHostsFrom } from "../src/hosts.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
export async function buildTrialWorker({ outDir = join(root, "dist"), hosts = trialHostsFrom(process.env.TRIAL_HOSTS), release = process.env.TRIAL_BUILD ?? "dev" } = {}) {
  await mkdir(outDir, { recursive: true });
  const result = await build({
    entryPoints: [join(root, "src/sw.ts")],
    outfile: join(outDir, "sw.js"),
    bundle: true, minify: true, format: "iife", platform: "browser", target: "es2022", metafile: true, logLevel: "warning",
    define: { TRIAL_HOSTS: JSON.stringify(hosts), TRIAL_BUILD: JSON.stringify(release), "import.meta.url": "self.location.href" },
  });
  const wasm = createRequire(import.meta.url).resolve("@sqlite.org/sqlite-wasm/sqlite3.wasm");
  await copyFile(wasm, join(outDir, "sqlite3.wasm"));
  return { metafile: result.metafile, sw: join(outDir, "sw.js"), wasm: join(outDir, "sqlite3.wasm") };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { sw } = await buildTrialWorker();
  console.log(`built ${dirname(sw)}`);
}
