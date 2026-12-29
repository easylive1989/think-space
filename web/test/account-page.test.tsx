import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({ owner: true, logout: vi.fn(), logoutAll: vi.fn() }));
vi.mock("../src/auth/auth", () => ({
  useAuth: () => ({ owner: mocks.owner, loading: false, logout: mocks.logout, logoutAll: mocks.logoutAll }),
}));

import { AccountSection } from "../src/pages/AccountSection";
import { readDraft, writeDraft } from "../src/reader/article-draft";
import { setLeaveGuard } from "../src/shell/leave-guard";

const show = () => {
  const at = memoryLocation({ path: "/settings/account", record: true });
  render(<Router hook={at.hook}><AccountSection /></Router>);
  return at;
};

afterEach(() => { cleanup(); mocks.owner = true; mocks.logout.mockReset(); mocks.logoutAll.mockReset(); localStorage.clear(); vi.restoreAllMocks(); });

describe("設定 › 帳號", () => {
  it("signs out, back to the home page", async () => {
    mocks.logout.mockResolvedValue(undefined);
    const at = show();
    fireEvent.click(screen.getByRole("button", { name: "登出" }));
    await waitFor(() => expect(at.history.at(-1)).toBe("/"));
    expect(mocks.logout).toHaveBeenCalledTimes(1);
  });

  it("asks a page still saving before signing out", async () => {
    mocks.logout.mockResolvedValue(undefined);
    show();
    const asked: string[] = [];
    const release = setLeaveGuard(async (why) => { asked.push(why); return false; });
    fireEvent.click(screen.getByRole("button", { name: "登出" }));
    await act(async () => {});
    expect(asked).toEqual(["logout"]);
    expect(mocks.logout).not.toHaveBeenCalled();
    release();
  });

  it("signs out of every device once that is confirmed, back to the home page", async () => {
    mocks.logoutAll.mockResolvedValue(undefined);
    const confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
    const at = show();
    fireEvent.click(screen.getByRole("button", { name: "登出所有裝置" }));
    await waitFor(() => expect(at.history.at(-1)).toBe("/"));
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(mocks.logoutAll).toHaveBeenCalledTimes(1);
    expect(mocks.logout).not.toHaveBeenCalled();
  });

  it("does nothing when signing out of every device is not confirmed", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const at = show();
    fireEvent.click(screen.getByRole("button", { name: "登出所有裝置" }));
    await act(async () => {});
    expect(mocks.logoutAll).not.toHaveBeenCalled();
    expect(at.history.at(-1)).toBe("/settings/account");
  });

  describe("with edits to articles not saved yet", () => {
    const typed = (...titles: string[]) => titles.forEach((title, i) => writeDraft(localStorage, `a${i}`, { title, body: "x", base: 1, at: i }));
    const kept = () => [0, 1, 2, 3].filter((i) => readDraft(localStorage, `a${i}`)).length;

    it("names them before signing out, and clears them once signed out", async () => {
      typed("一", "", "三", "四");
      mocks.logout.mockImplementation(async () => { expect(kept()).toBe(4); });
      const asked = vi.spyOn(window, "confirm").mockReturnValue(true);
      const at = show();
      fireEvent.click(screen.getByRole("button", { name: "登出" }));
      await waitFor(() => expect(at.history.at(-1)).toBe("/"));
      expect(asked.mock.calls).toEqual([[expect.stringMatching(/^清掉 4 篇沒存的修改並登出？「四」「三」「未命名」等 4 篇的修改只留在這台裝置/)]]);
      expect(kept()).toBe(0);
    });

    it("stays signed in with them kept when that is not confirmed", async () => {
      typed("一");
      vi.spyOn(window, "confirm").mockReturnValue(false);
      const at = show();
      fireEvent.click(screen.getByRole("button", { name: "登出" }));
      await act(async () => {});
      expect(mocks.logout).not.toHaveBeenCalled();
      expect(at.history.at(-1)).toBe("/settings/account");
      expect(kept()).toBe(1);
    });

    it("keeps what another tab typed after the question", async () => {
      typed("一", "二");
      vi.spyOn(window, "confirm").mockReturnValue(true);
      mocks.logout.mockImplementation(async () => { writeDraft(localStorage, "a1", { title: "二", body: "再打的", base: 1, at: 99 }); });
      const at = show();
      fireEvent.click(screen.getByRole("button", { name: "登出" }));
      await waitFor(() => expect(at.history.at(-1)).toBe("/"));
      expect(readDraft(localStorage, "a0")).toBeNull();
      expect(readDraft(localStorage, "a1")?.body).toBe("再打的");
    });

    it("asks once for every device, saying both", async () => {
      typed("一");
      mocks.logoutAll.mockResolvedValue(undefined);
      const asked = vi.spyOn(window, "confirm").mockReturnValue(true);
      show();
      fireEvent.click(screen.getByRole("button", { name: "登出所有裝置" }));
      await waitFor(() => expect(kept()).toBe(0));
      expect(asked).toHaveBeenCalledTimes(1);
      expect(asked.mock.calls[0]![0]).toContain("會登出每一台登入過的裝置");
    });
  });

  it("has no 管理帳號: the site has one owner and no admin page", () => {
    show();
    expect(screen.queryByRole("link", { name: "打開管理頁" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "管理帳號" })).toBeNull();
  });
});
