import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";
import react from "@vitejs/plugin-react";
import { CONTENT_SECURITY_POLICY, REFERRER_POLICY } from "../shared/src/csp";
import { pdfjsAssets } from "./vite-pdfjs-assets";
import { webManifest } from "./vite-web-manifest";
import { licenses } from "./vite-licenses";
import { serviceWorker } from "./vite-service-worker";
import { siteVersion } from "./vite-version";
import { TRIAL_WORKER_PACKAGES } from "../trial/src/worker-packages";

const apiTarget = process.env.API_TARGET ?? "http://localhost:8787";
// the Claude connector's MCP server and OAuth metadata are the server's too
const proxy = Object.fromEntries(["/api", "/mcp", "/.well-known"].map((path) => [path, { target: apiTarget, changeOrigin: false }]));

export default defineConfig(({ mode }) => ({
  // the trial (vite build --mode trial, from trial/scripts/build-site.mjs) is not an app to add to the home screen and has a
  // Service Worker of its own; its
  // licenses page credits what its Service Worker brings too
  plugins: mode === "trial" ? [react(), pdfjsAssets(), licenses(TRIAL_WORKER_PACKAGES)] : [react(), pdfjsAssets(), webManifest(), serviceWorker(), licenses()],
  // a literal in every module, so what only the trial has (or only the site has) is dropped from the other build
  define: { __TRIAL__: JSON.stringify(mode === "trial"), __VERSION__: JSON.stringify(siteVersion()) },
  server: { proxy },
  // the production server's policy (static-routes), so every e2e scenario runs under it; not in dev (React refresh)
  preview: { proxy, headers: { "Content-Security-Policy": CONTENT_SECURITY_POLICY, "Referrer-Policy": REFERRER_POLICY } },
  test: {
    environment: "jsdom",
    // one jsdom per worker, each file still in its own context (making a jsdom for every file was half the time)
    pool: "vmThreads",
    // vitest's own default is one fewer worker than CPUs, which on CI's 2 CPUs is a single worker running every file
    // in turn; two keep both CPUs busy (each file mostly waits on imports and I/O)
    maxWorkers: Math.max(2, availableParallelism() - 1),
    include: ["test/**/*.test.ts?(x)"],
    setupFiles: ["test/setup-locale.ts", "test/setup-dom.ts"],
  },
}));
