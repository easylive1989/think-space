import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin, Rollup } from "vite";

/**
 * false turns the site's Service Worker off: the next deploy serves sw/let-go.js as /sw.js, which browsers that have
 * the worker pick up and let go of it, and pages no longer ask for one (docs/deploy.md「關掉 Service Worker」)
 */
const ON = true;

const source = (name: string) => readFileSync(fileURLToPath(new URL(`./sw/${name}`, import.meta.url)), "utf8");

/** what the page loads lazily and needs with no network: the articles kept on the device (docs/adr/0141-offline-articles.md) */
const OFFLINE = /[\\/]src[\\/]offline[\\/]OfflineReading\.tsx$/;

/** the files the page needs before anything is asked for lazily (the entry, what it imports, and their styles), and OFFLINE's */
export function shellFiles(bundle: Rollup.OutputBundle): { entry: string; files: string[] } {
  const entry = Object.values(bundle).find((f): f is Rollup.OutputChunk => f.type === "chunk" && f.isEntry && !!f.facadeModuleId?.endsWith("index.html"));
  if (!entry) throw new Error("no entry of index.html in the build");
  const files = new Set<string>();
  const add = (name: string) => {
    if (files.has(name)) return;
    files.add(name);
    const file = bundle[name];
    if (file?.type !== "chunk") return;
    (file as { viteMetadata?: { importedCss: Set<string> } }).viteMetadata?.importedCss.forEach((css) => files.add(css));
    file.imports.forEach(add);
  };
  add(entry.fileName);
  const offline = Object.values(bundle).find((f): f is Rollup.OutputChunk => f.type === "chunk" && Object.keys(f.modules).some((m) => OFFLINE.test(m)));
  if (!offline) throw new Error("no offline reading in the build");
  add(offline.fileName);
  return { entry: `/${entry.fileName}`, files: [...files].map((f) => `/${f}`).sort() };
}

/** Writes /sw.js, and tells the page to register it (shell/service-worker.ts). Only in the site's build. */
export function serviceWorker(): Plugin {
  return {
    name: "think-service-worker",
    apply: "build",
    enforce: "post",
    transformIndexHtml: () => (ON ? [{ tag: "meta", attrs: { name: "think-service-worker", content: "/sw.js" }, injectTo: "head" }] : []),
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        if (!ON) { this.emitFile({ type: "asset", fileName: "sw.js", source: source("let-go.js") }); return; }
        const page = bundle["index.html"];
        if (page?.type !== "asset") throw new Error("no index.html in the build");
        const { entry, files } = shellFiles(bundle);
        const build = createHash("sha256").update(page.source).update(files.join("\n")).digest("hex").slice(0, 12);
        this.emitFile({ type: "asset", fileName: "sw.js", source: source("site.js").replace("__SHELL__", () => JSON.stringify({ build, entry, files })) });
      },
    },
  };
}
