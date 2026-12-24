import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ backup: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, backupSettings: mocks.backup } };
});

import { SyncLight } from "../src/shell/SyncLight";
import { reportSave, resetSyncState } from "../src/shell/sync-state";

const backup = {
  enabled: true, snapshotAt: 1, snapshotError: null, verifiedAt: 1, verifyError: null,
  filesPending: 0, filesFailing: 0, fileError: null, problems: [],
  usage: null, usageError: null, usageLimit: 10 * 1024 ** 3,
};
beforeEach(() => {
  mocks.backup.mockResolvedValue(backup);
});
afterEach(() => { cleanup(); resetSyncState(); vi.useRealTimers(); for (const m of Object.values(mocks)) m.mockReset(); });

const light = () => screen.getByRole("link", { name: /^設定（同步狀態/ });

describe("SyncLight", () => {
  it("is green once the server says the backup is fine, and is 設定's gear with no pop-up", async () => {
    render(<SyncLight placement="ribbon" />);
    await waitFor(() => expect(light().dataset.tone).toBe("ok"));
    expect(light().getAttribute("aria-label")).toBe("設定（同步狀態：已備份）");
    expect(light().getAttribute("href")).toBe("/settings");
    fireEvent.mouseEnter(light());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens 設定 through the page's guard", async () => {
    const { memoryLocation } = await import("wouter/memory-location");
    const { Router } = await import("wouter");
    const { setLeaveGuard } = await import("../src/shell/leave-guard");
    const at = memoryLocation({ path: "/s/abc", record: true });
    render(<Router hook={at.hook}><SyncLight placement="header" /></Router>);
    let answer = false;
    const release = setLeaveGuard(async () => answer);
    fireEvent.click(light());
    await act(async () => {});
    expect(at.history!.at(-1)).toBe("/s/abc");
    answer = true;
    fireEvent.click(light());
    await waitFor(() => expect(at.history!.at(-1)).toBe("/settings"));
    expect(light().getAttribute("aria-current")).toBe("page");
    release();
  });

  it("follows an open canvas's saves, worst first", async () => {
    render(<SyncLight placement="ribbon" />);
    await waitFor(() => expect(light().dataset.tone).toBe("ok"));
    act(() => reportSave("a", { status: "saving", dirty: 1 }));
    expect(light().dataset.tone).toBe("busy");
    expect(light().dataset.save).toBe("saving");
    act(() => reportSave("a", { status: "blocked", dirty: 1, message: "登入已過期，請重新登入" }));
    expect(light().dataset.tone).toBe("error");
    expect(light().getAttribute("aria-label")).toBe("設定（同步狀態：登入已過期，請重新登入）");
    act(() => reportSave("a", null));
    expect(light().dataset.save).toBeUndefined();
  });

  it("is red with the backup's problem", async () => {
    mocks.backup.mockResolvedValue({ ...backup, problems: ["snapshot_stale"] });
    render(<SyncLight placement="ribbon" />);
    await waitFor(() => expect(light().dataset.tone).toBe("error"));
    expect(light().getAttribute("aria-label")).toBe("設定（同步狀態：超過兩天沒有成功的每日快照）");
  });

  it("reads the server's state again when the tab is shown, and after a save", async () => {
    render(<SyncLight placement="ribbon" />);
    await waitFor(() => expect(mocks.backup).toHaveBeenCalledTimes(1));
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(mocks.backup).toHaveBeenCalledTimes(2));
    vi.useFakeTimers();
    act(() => reportSave("a", { status: "saving", dirty: 1 }));
    act(() => reportSave("a", { status: "saved", lastSavedAt: 2 }));
    await act(async () => { vi.advanceTimersByTime(2_000); });
    expect(mocks.backup).toHaveBeenCalledTimes(3);
  });

  it("stops asking once no light is on the page", async () => {
    const { unmount } = render(<SyncLight placement="ribbon" />);
    await waitFor(() => expect(mocks.backup).toHaveBeenCalledTimes(1));
    unmount();
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((r) => setTimeout(r, 10));
    expect(mocks.backup).toHaveBeenCalledTimes(1);
  });
});
