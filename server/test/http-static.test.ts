import { describe, it, expect, beforeAll } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONTENT_SECURITY_POLICY } from "@think/shared";
import { makeApp } from "./helpers";

let app: ReturnType<typeof makeApp>["app"];

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "think-web-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), '<!doctype html><div id="root"></div>');
  // the Service Worker that lets go of the trial's, should it ever be served here (web/public/sw.js)
  writeFileSync(join(dir, "sw.js"), "self.registration.unregister();");
  writeFileSync(join(dir, "assets", "app-abc123.js"), "console.log(1)");
  writeFileSync(join(dir, "assets", "manifest-abc123.webmanifest"), '{"display":"standalone"}');
  // pdf.js: a module worker, and decoders compiled from wasm
  writeFileSync(join(dir, "assets", "pdf.worker.min-abc123.mjs"), "export {}");
  mkdirSync(join(dir, "assets", "pdfjs-1.0.0", "wasm"), { recursive: true });
  writeFileSync(join(dir, "assets", "pdfjs-1.0.0", "wasm", "openjpeg.wasm"), Buffer.from([0, 0x61, 0x73, 0x6d]));
  // a file next to the build that must never be reachable
  writeFileSync(join(dir, "..", "think-web-secret.txt"), "secret");
  app = makeApp({ webDist: dir }).app;
});

describe("web build", () => {
  it("serves hashed assets as immutable", async () => {
    const res = await app.request("/assets/app-abc123.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/javascript/);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("serves the web app manifest (add to home screen) with its media type, logged in or not", async () => {
    const res = await app.request("/assets/manifest-abc123.webmanifest");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/manifest\+json/);
    expect(await res.json()).toEqual({ display: "standalone" });
  });

  it("answers app routes with index.html that is never cached", async () => {
    for (const path of ["/", "/s/some-space", "/search?q=x", "/login"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(await res.text()).toContain('<div id="root">');
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("same-origin");
    }
  });

  it("lets pages run only the site's own scripts (an e-book's script must never run as the owner)", async () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/'unsafe-inline'|'unsafe-eval'|blob:|data:/);
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("form-action 'self'");
    for (const path of ["/", "/s/some-space", "/books/some-book", "/read"]) {
      const res = await app.request(path);
      expect(res.headers.get("content-security-policy"), path).toBe(CONTENT_SECURITY_POLICY);
    }
  });

  it("serves a module worker as javascript and wasm as wasm", async () => {
    const worker = await app.request("/assets/pdf.worker.min-abc123.mjs");
    expect(worker.status).toBe(200);
    expect(worker.headers.get("content-type")).toMatch(/javascript/);
    const wasm = await app.request("/assets/pdfjs-1.0.0/wasm/openjpeg.wasm");
    expect(wasm.status).toBe(200);
    expect(wasm.headers.get("content-type")).toBe("application/wasm");
    expect(wasm.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("never answers a missing asset with html, so a stale tab cannot run html as javascript", async () => {
    const res = await app.request("/assets/app-old999.js");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type") ?? "").not.toMatch(/html/);
  });

  it("answers files the build does not have with 404, not the app page", async () => {
    for (const path of ["/favicon.ico", "/robots.txt", "/s/abc.def", "/apple-touch-icon.png"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("content-type") ?? "", path).not.toMatch(/html/);
    }
  });

  it("serves the Service Worker that lets go of the trial's, never kept stale", async () => {
    const res = await app.request("/sw.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/javascript/);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.text()).toBe("self.registration.unregister();");
  });

  it("keeps unknown api paths as json 404", async () => {
    const res = await app.request("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("does not leave the web directory", async () => {
    for (const path of ["/assets/..%2F..%2Fthink-web-secret.txt", "/assets/%2E%2E/%2E%2E/think-web-secret.txt", "/..%2Fthink-web-secret.txt"]) {
      const res = await app.request(path);
      expect(await res.text(), path).not.toContain("secret");
    }
  });

  it("serves no web files when WEB_DIST is not set", async () => {
    expect((await makeApp().app.request("/")).status).toBe(404);
  });

  it("reports health without a session", async () => {
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
