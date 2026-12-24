import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({ owner: true, logout: vi.fn(), logoutAll: vi.fn() }));
vi.mock("../src/auth/auth", () => ({
  useAuth: () => ({ owner: mocks.owner, loading: false, logout: mocks.logout, logoutAll: mocks.logoutAll }),
}));

import { AccountSection } from "../src/pages/AccountSection";
import { setLeaveGuard } from "../src/shell/leave-guard";

const show = () => {
  const at = memoryLocation({ path: "/settings/account", record: true });
  render(<Router hook={at.hook}><AccountSection /></Router>);
  return at;
};

afterEach(() => { cleanup(); mocks.owner = true; mocks.logout.mockReset(); mocks.logoutAll.mockReset(); vi.restoreAllMocks(); });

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

  it("has no 管理帳號: the site has one owner and no admin page", () => {
    show();
    expect(screen.queryByRole("link", { name: "打開管理頁" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "管理帳號" })).toBeNull();
  });
});
