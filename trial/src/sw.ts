/**
 * The trial's Service Worker (docs/superpowers/specs/2026-11-19-trial-design.md): it answers the page's /api/* from
 * the visitor's own database; pages and files come from the network as on any site. Built by scripts/build.mjs.
 */
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { createSqlite } from "./sqlite";
import { createTrialDb } from "./trial-db";
import { createIdbStore } from "./idb-store";
import { createIdbFiles } from "./trial-files";
import { makeImage } from "./images";
import { servesHost } from "./hosts";
import { fillTemplate } from "./template";

declare const TRIAL_HOSTS: string[];
declare const TRIAL_BUILD: string;

// the parts of a Service Worker's global scope used here (the project's lib is the DOM's)
interface FetchEventLike extends Event {
  request: Request;
  respondWith(answer: Promise<Response>): void;
  waitUntil(work: Promise<unknown>): void;
}
interface WorkerScope {
  location: Location;
  registration: { unregister(): Promise<boolean> };
  clients: { claim(): Promise<void> };
  addEventListener(type: "fetch", listener: (event: FetchEventLike) => void): void;
  addEventListener(type: "activate", listener: (event: FetchEventLike) => void): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  skipWaiting(): Promise<void>;
}
const scope = self as unknown as WorkerScope;

if (!servesHost(scope.location.hostname, TRIAL_HOSTS)) {
  // not the trial's host: take nothing, and go
  void scope.registration.unregister();
} else {
  let trial: Promise<ReturnType<typeof createTrialDb>> | undefined;
  const start = async () => {
    const init = sqlite3InitModule as (options?: object) => ReturnType<typeof sqlite3InitModule>;
    const sqlite3 = await init({ locateFile: () => "/sqlite3.wasm", print: () => {}, printErr: () => {} });
    return createTrialDb({ sqlite: createSqlite(sqlite3), store: createIdbStore(), fresh: fillTemplate, files: createIdbFiles(), images: makeImage });
  };

  // the first visit's page is taken at once (it waits for that); an update waits for every tab of the old one to close
  scope.addEventListener("activate", (event) => event.waitUntil(scope.clients.claim()));
  // a page of this release asks the waiting worker to take over now (web/src/trial/update.tsx: 更新)
  scope.addEventListener("message", (event) => { if (event.data === "skip-waiting") void scope.skipWaiting(); });
  scope.addEventListener("fetch", (event) => {
    const url = new URL(event.request.url);
    if (url.origin !== scope.location.origin || !url.pathname.startsWith("/api/")) return;
    if (url.pathname === "/api/trial/build") {
      event.respondWith(Promise.resolve(Response.json({ build: TRIAL_BUILD })));
      return;
    }
    event.respondWith((async () => {
      const mine = (trial ??= start());
      try {
        const db = await mine;
        return await db.handle(event.request, { mode: event.request.mode, waitUntil: (work) => event.waitUntil(work) });
      } catch (err) {
        // starting again only if no request has started it again since
        if (trial === mine) trial = undefined;
        console.error(err);
        return Response.json({ error: "trial_unavailable" }, { status: 503 });
      }
    })());
  });
}
