import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { PrivacyPage } from "../src/pages/PrivacyPage";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("PrivacyPage", () => {
  it("says what Google 登入 gives the site, and what is sent to other services, asking the server nothing", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    render(<Router hook={memoryLocation({ path: "/privacy" }).hook}><PrivacyPage /></Router>);
    expect(screen.getByRole("heading", { level: 1, name: "Think Space 隱私權政策" })).toBeTruthy();
    // the three scopes the client asks for, and nothing more
    expect(screen.getByText(/openid、email、profile/)).toBeTruthy();
    // the services the content can go to
    for (const name of ["Cloudflare", "Anthropic", "OpenAI", "Groq"]) expect(screen.getAllByText(new RegExp(name)).length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "刪除你的資料" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "開放原始碼授權" }).getAttribute("href")).toBe("/licenses");
    expect(fetch).not.toHaveBeenCalled();
  });
});
