import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({ owner: true }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: mocks.owner, loading: false, logout: async () => {} }) }));
const ai = vi.hoisted(() => ({
  view: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } as any,
  saved: [] as any[], checked: [] as any[], removedAt: null as number | null,
}));
const review = vi.hoisted(() => ({ view: { enabled: true, hour: 5, invite: true }, saved: [] as any[] }));
const assistant = vi.hoisted(() => ({ view: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } as any, saved: [] as any[] }));
const writer = vi.hoisted(() => ({ view: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" } as any, saved: [] as any[] }));
const brief = vi.hoisted(() => ({
  view: { provider: "anthropic", model: "claude-haiku-5-5", effort: "low", prompt: "預設的", defaultPrompt: "預設的" } as any, saved: [] as any[],
}));
const image = vi.hoisted(() => ({ view: { model: null } as { model: string | null }, saved: [] as string[] }));
const groq = vi.hoisted(() => ({ view: { model: "whisper-large-v3" } as any, saved: [] as any[], checked: [] as string[] }));
/** this browser's vault: the keys it has, and whether it can keep any */
const vault = vi.hoisted(() => ({ keys: {} as Record<string, string>, available: true, listeners: new Set<() => void>() }));
vi.mock("../src/settings/browser-keys", async () => {
  const { useEffect, useState } = await import("react");
  const { keyHint } = await import("@think/shared");
  const told = () => { for (const l of vault.listeners) l(); };
  return {
    useKeyHints: () => {
      const read = () => ({ available: vault.available, hints: Object.fromEntries(Object.entries(vault.keys).map(([o, k]) => [o, keyHint(k)])) });
      const [state, setState] = useState(read);
      useEffect(() => {
        const l = () => setState(read());
        vault.listeners.add(l);
        return () => { vault.listeners.delete(l); };
      }, []);
      return state;
    },
    keepKey: async (owner: string, key: string) => { vault.keys = { ...vault.keys, [owner]: key }; told(); },
    forgetKey: async (owner: string) => { const { [owner]: _gone, ...rest } = vault.keys; vault.keys = rest; told(); },
  };
});
vi.mock("../src/api/client", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    api: {
      checkAiKey: async (provider: string, apiKey: string) => {
        ai.checked.push([provider, apiKey]);
        if (apiKey.includes("bad")) throw new real.ApiError(400, "invalid_key", { error: "invalid_key" });
        return { ok: true };
      },
      aiKeysRemoved: async () => ({ removedAt: ai.removedAt }),
      aiSettings: async () => ai.view,
      saveAiSettings: async (input: any) => { ai.saved.push(input); ai.view = { ...input }; return ai.view; },
      agentSettings: async () => assistant.view,
      saveAgentSettings: async (input: any) => { assistant.saved.push(input); assistant.view = { ...input }; return assistant.view; },
      reviewSettings: async () => review.view,
      saveReviewSettings: async (input: any) => { review.saved.push(input); review.view = { ...input }; return review.view; },
      briefSettings: async () => brief.view,
      saveBriefSettings: async (input: any) => {
        brief.saved.push(input);
        if (!input.prompt.trim()) throw new real.ApiError(400, "invalid_prompt", { error: "invalid_prompt" });
        brief.view = { ...brief.view, ...input, prompt: input.prompt.trim() };
        return brief.view;
      },
      imageSettings: async () => image.view,
      saveImageSettings: async (model: string) => { image.saved.push(model); image.view = { model }; return image.view; },
      backupSettings: async () => ({ enabled: false, problems: [] }),
      authOptions: async () => ({ password: true, google: false }),
      accountDisk: async () => ({ usedBytes: null, quotaBytes: null }),
      speechSettings: async () => groq.view,
      saveSpeechSettings: async (input: any) => { groq.saved.push(input); groq.view = { model: input.model }; return groq.view; },
      checkSpeechKey: async (apiKey: string) => {
        groq.checked.push(apiKey);
        if (apiKey === "gsk_bad_key_000000") throw new real.ApiError(400, "invalid_key", { error: "invalid_key" });
        return { ok: true };
      },
    },
  };
});

import { SettingsPage } from "../src/pages/SettingsPage";

const show = (part?: string) => {
  const at = memoryLocation({ path: part ? `/settings/${part}` : "/settings" });
  render(<Router hook={at.hook}><SettingsPage part={part} /></Router>);
};
const section = (name: string) => screen.getByRole("group", { name });

beforeEach(() => {
  localStorage.clear();
  ai.saved = []; ai.checked = []; ai.removedAt = null;
  ai.view = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" };
  vault.keys = {}; vault.available = true; vault.listeners.clear();
});
afterEach(() => { cleanup(); mocks.owner = true; localStorage.clear(); });

describe("SettingsPage", () => {
  it("links to the open source licenses, at its end", () => {
    show();
    expect(screen.getByRole("link", { name: "開放原始碼授權" }).getAttribute("href")).toBe("/licenses");
  });

  it("changes an article's text size, the same one Aa in an article changes", () => {
    localStorage.setItem("think.articleFontSize", "110");
    show("reading");
    const article = section("文章字級");
    expect(within(article).getByText("110%")).toBeTruthy();
    fireEvent.click(within(article).getByRole("button", { name: "放大字級" }));
    expect(within(article).getByText("120%")).toBeTruthy();
    expect(localStorage.getItem("think.articleFontSize")).toBe("120");
  });

  it("turns the daily review off and on, and changes its hour, on the server", async () => {
    show("reading");
    const box = await screen.findByRole("region", { name: "每日回顧" });
    const on = within(box).getByRole("checkbox", { name: /每天產生回顧/ }) as HTMLInputElement;
    const invite = within(box).getByRole("checkbox", { name: /打開網站時問我要不要回顧/ }) as HTMLInputElement;
    await waitFor(() => expect(on.checked).toBe(true));
    const hour = within(box).getByRole("combobox", { name: "產生的時間" }) as HTMLSelectElement;
    expect(hour.value).toBe("5");
    fireEvent.click(on);
    await waitFor(() => expect(review.saved.at(-1)).toEqual({ enabled: false, hour: 5, invite: true }));
    expect(hour.disabled).toBe(true);
    // 和 AI 一起回顧's asking goes with the reviews: off (and not to be changed) while they are
    expect([invite.checked, invite.disabled]).toEqual([false, true]);
    fireEvent.click(on);
    fireEvent.change(hour, { target: { value: "21" } });
    await waitFor(() => expect(review.saved.at(-1)).toEqual({ enabled: true, hour: 21, invite: true }));
    expect(within(box).getByText(/21:00 以後打開的算進隔天/)).toBeTruthy();
    expect(invite.checked).toBe(true);
    fireEvent.click(invite);
    await waitFor(() => expect(review.saved.at(-1)).toEqual({ enabled: true, hour: 21, invite: false }));
  });

  it("changes an EPUB's text size and colours, the same ones Aa in a book changes", () => {
    show("reading");
    const size = section("電子書字級");
    expect(within(size).getByText("100%")).toBeTruthy();
    fireEvent.click(within(size).getByRole("button", { name: "縮小字級" }));
    fireEvent.click(within(section("電子書主題")).getByRole("button", { name: "暗色" }));
    expect(JSON.parse(localStorage.getItem("think.epubLook")!)).toEqual({ fontSize: 90, theme: "dark" });
    expect(within(section("電子書主題")).getByRole("button", { name: "暗色" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a key for each provider in this browser alone, once the server has tried it", async () => {
    show("ai");
    // a provider without a key is one row with 設定 key: the field only opens when asked
    fireEvent.click(await screen.findByRole("button", { name: "設定 OpenAI API key" }));
    expect(screen.getByRole("button", { name: "設定 Claude API key" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "設定 Gemini API key" })).toBeNull();
    expect(screen.queryByLabelText("Claude API key")).toBeNull();
    expect(screen.getAllByText(/key 只存在這個瀏覽器，其他裝置要各自輸入/).length).toBeGreaterThan(0);
    const input = screen.getByLabelText("OpenAI API key");
    fireEvent.change(input, { target: { value: "sk-proj-bad-key-000" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存 OpenAI API key" }));
    expect((await screen.findByRole("alert")).textContent).toContain("OpenAI API key 不能用");
    // a key that does not work is not kept
    expect(vault.keys).toEqual({});
    fireEvent.change(screen.getByLabelText("OpenAI API key"), { target: { value: "sk-proj-good-key-1234" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存 OpenAI API key" }));
    expect(await screen.findByText("sk-proj-…1234")).toBeTruthy();
    expect(screen.getByText("已設定")).toBeTruthy();
    expect(screen.queryByLabelText("OpenAI API key")).toBeNull();
    expect(ai.checked).toEqual([["openai", "sk-proj-bad-key-000"], ["openai", "sk-proj-good-key-1234"]]);
    expect(vault.keys).toEqual({ openai: "sk-proj-good-key-1234" });
    // 更換 opens the field again, 取消 closes it
    fireEvent.click(screen.getByRole("button", { name: "更換 OpenAI API key" }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByLabelText("OpenAI API key")).toBeNull();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "拿掉 OpenAI API key" }));
    expect(await screen.findByRole("button", { name: "設定 OpenAI API key" })).toBeTruthy();
    expect(vault.keys).toEqual({});
  });

  it("says so where this browser cannot keep a key, and offers no field", async () => {
    vault.available = false;
    show("ai");
    expect((await screen.findAllByRole("alert")).some((a) => a.textContent!.includes("這個瀏覽器不能存 key"))).toBe(true);
    expect((screen.getByRole("button", { name: "設定 Claude API key" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    show("speech");
    await screen.findByLabelText("語音轉文字模型");
    expect(screen.queryByLabelText("Groq API key")).toBeNull();
  });

  it("says once that the keys the server kept were deleted, and to make new ones", async () => {
    ai.removedAt = 1763424000000;
    show("ai");
    const notice = await screen.findByText(/以前存在伺服器的 key 已刪除，建議到供應商換一把新的再輸入/);
    fireEvent.click(within(notice.parentElement!).getByRole("button", { name: "知道了" }));
    expect(screen.queryByText(/以前存在伺服器的 key 已刪除/)).toBeNull();
    cleanup();
    show("ai");
    await screen.findByLabelText("翻譯的模型");
    expect(screen.queryByText(/以前存在伺服器的 key 已刪除/)).toBeNull();
    // an account that never kept a key is told nothing
    cleanup();
    localStorage.clear();
    ai.removedAt = null;
    show("ai");
    await screen.findByLabelText("翻譯的模型");
    expect(screen.queryByText(/以前存在伺服器的 key 已刪除/)).toBeNull();
  });

  it("chooses translating's provider and model, keeping the effort where the new provider has it", async () => {
    vault.keys = { anthropic: "sk-ant-api03-aaaaaaaa9999" };
    ai.view = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "max" };
    show("ai");
    const model = await screen.findByLabelText("翻譯的模型");
    expect(within(model).getByRole("group", { name: "OpenAI（還沒設 key）" })).toBeTruthy();
    expect(within(model).getByRole("group", { name: "Claude" })).toBeTruthy();
    expect(within(model).queryByRole("group", { name: /Gemini/ })).toBeNull();
    fireEvent.change(model, { target: { value: "openai/gpt-6-astra" } });
    await screen.findByDisplayValue(/GPT-6 Astra/);
    expect(ai.saved).toEqual([{ provider: "openai", model: "gpt-6-astra", effort: "max" }]);
    const effort = screen.getByRole("group", { name: "翻譯的 effort" });
    expect(within(effort).getByRole("button", { name: "max" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(model.closest("section")!).getByText(/這個瀏覽器還沒設 OpenAI API key，先在上面設定/)).toBeTruthy();
    fireEvent.click(within(effort).getByRole("button", { name: "high" }));
    await vi.waitFor(() => expect(ai.saved).toHaveLength(2));
    expect(ai.saved[1]).toEqual({ provider: "openai", model: "gpt-6-astra", effort: "high" });
    expect(assistant.saved).toEqual([]);
  });

  it("gives AI 生成 (the agent, on whiteboards and articles alike) one model and effort; no 白板 AI or 文章 AI apart", async () => {
    assistant.saved = [];
    show("ai");
    fireEvent.change(await screen.findByLabelText("AI 生成的模型"), { target: { value: "anthropic/claude-opus-5-5" } });
    await screen.findByDisplayValue(/Opus/);
    fireEvent.click(within(screen.getByRole("group", { name: "AI 生成的 effort" })).getByRole("button", { name: "low" }));
    await vi.waitFor(() => expect(assistant.saved).toHaveLength(2));
    expect(assistant.saved).toEqual([
      { provider: "anthropic", model: "claude-opus-5-5", effort: "medium" }, { provider: "anthropic", model: "claude-opus-5-5", effort: "low" },
    ]);
    expect(ai.saved.filter((s) => s.model === "claude-opus-5-5")).toEqual([]);
    expect(screen.queryByLabelText("白板 AI 的模型")).toBeNull();
    expect(screen.queryByLabelText("文章 AI 的模型")).toBeNull();
    expect(screen.getByRole("region", { name: "生圖" })).toBeTruthy();
  });

  it("gives AI 簡介 its own model and a prompt, saved as it is left, never empty, and put back by 恢復預設", async () => {
    brief.saved = [];
    brief.view = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low", prompt: "預設的", defaultPrompt: "預設的" };
    show("ai");
    const region = await screen.findByRole("region", { name: "AI 簡介" });
    expect((within(region).getByLabelText("AI 簡介的模型") as HTMLSelectElement).value).toBe("anthropic/claude-haiku-5-5");
    const prompt = within(region).getByLabelText("Prompt") as HTMLTextAreaElement;
    expect(prompt.value).toBe("預設的");
    fireEvent.change(prompt, { target: { value: "寫三句話" } });
    fireEvent.blur(prompt);
    await within(region).findByText("✓ 已儲存");
    expect(brief.saved.at(-1)).toEqual({ provider: "anthropic", model: "claude-haiku-5-5", effort: "low", prompt: "寫三句話" });
    // the model changed keeps the prompt saved
    fireEvent.change(within(region).getByLabelText("AI 簡介的模型"), { target: { value: "anthropic/claude-sonnet-5-5" } });
    await vi.waitFor(() => expect(brief.saved.at(-1)).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "low", prompt: "寫三句話" }));
    const sent = brief.saved.length;
    fireEvent.change(prompt, { target: { value: "  " } });
    fireEvent.blur(prompt);
    await within(region).findByText(/Prompt 不能是空的/);
    expect(brief.saved).toHaveLength(sent);
    fireEvent.click(within(region).getByRole("button", { name: "恢復預設" }));
    await vi.waitFor(() => expect(brief.saved.at(-1).prompt).toBe("預設的"));
    expect(prompt.value).toBe("預設的");
  });

  it("chooses the picture model apart, from OpenAI's or Cloudflare's", async () => {
    vault.keys = { anthropic: "sk-ant-api03-aaaaaaaa9999" };
    image.view = { model: null }; image.saved = [];
    show("ai");
    const select = await screen.findByLabelText("生圖的模型");
    expect(within(select.closest("section")!).getByText(/這個瀏覽器還沒設 OpenAI 或 Cloudflare 的 key/)).toBeTruthy();
    expect(within(select).queryByRole("option", { name: /Claude/ })).toBeNull();
    expect(within(select).queryByRole("option", { name: /Nano Banana/ })).toBeNull();
    expect(select.querySelector('optgroup[label="Cloudflare（還沒設 key）"]')).toBeTruthy();
    expect(within(select).getByRole("option", { name: "Stable Diffusion XL" })).toBeTruthy();
    fireEvent.change(select, { target: { value: "gpt-image-2.6-sunburst" } });
    await vi.waitFor(() => expect(image.saved).toEqual(["gpt-image-2.6-sunburst"]));
    // the AI 生成 and 翻譯 selects have no Cloudflare: it only draws
    expect(screen.getByLabelText("AI 生成的模型").querySelector('optgroup[label^="Cloudflare"]')).toBeNull();
  });

  it("keeps Cloudflare's Account ID and API Token as one key, once the server has tried them", async () => {
    vault.keys = {}; ai.checked = [];
    show("ai");
    fireEvent.click(await screen.findByRole("button", { name: "設定 Cloudflare API Token" }));
    const account = screen.getByLabelText("Account ID");
    const token = screen.getByLabelText("API Token");
    // not an account id: said here, nothing is sent
    fireEvent.change(account, { target: { value: "not-an-account" } });
    fireEvent.change(token, { target: { value: "cf-good-token-000000000001" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存 Cloudflare API Token" }));
    expect((await screen.findByRole("alert")).textContent).toContain("32 個英數字");
    expect(ai.checked).toEqual([]);
    fireEvent.change(account, { target: { value: " 0123456789ABCDEF0123456789abcdef " } });
    fireEvent.click(screen.getByRole("button", { name: "儲存 Cloudflare API Token" }));
    expect(await screen.findByText("…0001")).toBeTruthy();
    expect(ai.checked).toEqual([["cloudflare", "0123456789abcdef0123456789abcdef:cf-good-token-000000000001"]]);
    expect(vault.keys.cloudflare).toBe("0123456789abcdef0123456789abcdef:cf-good-token-000000000001");
  });

  it("keeps the Groq API key in this browser beside the Claude one, once the server has tried it; the model is the server's", async () => {
    vault.keys = { anthropic: "sk-ant-api03-aaaaaaaa9999" };
    groq.view = { model: "whisper-large-v3" }; groq.saved = []; groq.checked = [];
    show("speech");
    const input = await screen.findByLabelText("Groq API key");
    fireEvent.change(input, { target: { value: "gsk_bad_key_000000" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存 Groq API key" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Groq API key 不能用");
    expect(vault.keys.groq).toBeUndefined();
    fireEvent.change(screen.getByLabelText("Groq API key"), { target: { value: "gsk_good_key_1234" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存 Groq API key" }));
    expect(await screen.findByText("gsk_…1234")).toBeTruthy();
    expect(groq.checked).toEqual(["gsk_bad_key_000000", "gsk_good_key_1234"]);
    expect(vault.keys.groq).toBe("gsk_good_key_1234");
    // the key never goes with the model
    expect(groq.saved).toEqual([]);
    // OpenAI's Whisper needs the AI section's OpenAI key, which this browser has not
    const model = screen.getByLabelText("語音轉文字模型");
    expect(within(model).getByRole("option", { name: /OpenAI Whisper（還沒設 key）/ })).toBeTruthy();
    expect(within(model).getByRole("option", { name: /turbo/ }).textContent).not.toContain("還沒設 key");
    fireEvent.change(model, { target: { value: "whisper-large-v3-turbo" } });
    await screen.findByDisplayValue(/turbo/);
    expect(groq.saved.at(-1)).toEqual({ model: "whisper-large-v3-turbo" });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "拿掉 Groq API key" }));
    expect(await screen.findByLabelText("Groq API key")).toBeTruthy();
    expect(vault.keys).toEqual({ anthropic: "sk-ant-api03-aaaaaaaa9999" });
  });

  it("is the owner's alone", () => {
    mocks.owner = false;
    show("reading");
    expect(screen.queryByRole("group", { name: "文章字級" })).toBeNull();
  });

  it("lists its parts, 同步與備份 with the light's word, and shows 帳號 when none is chosen", async () => {
    show();
    const nav = screen.getByRole("navigation", { name: "設定的分類" });
    expect(within(nav).getAllByRole("link").filter((a) => a.classList.contains("settings-nav-item")).map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["帳號", "/settings/account"], [expect.stringMatching(/^同步與備份/), "/settings/backup"], ["閱讀", "/settings/reading"],
      ["AI", "/settings/ai"], ["Podcast 逐字稿", "/settings/speech"], ["AI 連線與 API token", "/settings/connections"], ["垃圾桶", "/settings/trash"],
    ]);
    expect(within(nav).getByRole("link", { name: "帳號" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "登出" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "隱私權政策" }).getAttribute("href")).toBe("/privacy");
  });

  it("shows the part chosen, and only it", () => {
    show("reading");
    expect(screen.getByRole("heading", { name: "閱讀", level: 2 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "登出" })).toBeNull();
    expect(screen.getByRole("link", { name: "閱讀" }).getAttribute("aria-current")).toBe("page");
    // ‹ 設定 back to the list, for a phone
    expect(screen.getByRole("link", { name: "設定" }).getAttribute("href")).toBe("/settings");
  });
});
