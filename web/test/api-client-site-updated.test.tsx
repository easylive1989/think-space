import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

// a tab opened before a deploy: the key helpers' chunk has another name in the new build, so loading it fails
vi.mock("../src/settings/browser-keys", () => { throw new TypeError("Failed to fetch dynamically imported module"); });

import { api, ApiError } from "../src/api/client";
import { isSiteUpdated, SITE_UPDATED } from "../src/api/site-updated";
import { TranslationBar } from "../src/reader/TranslationBar";
import { TranscriptionBar } from "../src/reader/TranscriptionBar";

function server() {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(`${init.method ?? "GET"} ${url}`);
    const body = url === "/api/settings/groq" ? { model: "whisper-large-v3" } : { provider: "anthropic", model: "m", effort: "medium" };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); cleanup(); });

describe("a job started from a tab older than the site", () => {
  it("is not sent, and says the site was updated (translation, transcript, AI 生成)", async () => {
    const calls = server();
    const starts = [
      () => api.translateArticle("a1"),
      () => api.transcribeArticle("a1"),
      () => api.startAgent("space", "s1", { text: "hi", files: [], selected: [], view: { x: 0, y: 0, width: 1, height: 1 } }),
      () => api.startAgent("article", "a1", { text: "hi", files: [] }),
    ];
    for (const start of starts) {
      const err = await start().then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(isSiteUpdated(err)).toBe(true);
    }
    expect(calls.filter((c) => c.startsWith("POST"))).toEqual([]);
  });

  it("is told to reload, with a button that does", () => {
    render(<TranslationBar progress={null} problem="site_updated" onCancel={() => {}} onDismiss={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain(SITE_UPDATED);
    expect(screen.getByRole("button", { name: "重新整理" })).toBeTruthy();
    cleanup();
    render(<TranscriptionBar progress={null} problem="site_updated" onTranscribe={() => {}} onCancel={() => {}} onDismiss={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain(SITE_UPDATED);
    expect(screen.getByRole("button", { name: "重新整理" })).toBeTruthy();
  });
});
