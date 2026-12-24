import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const mocks = vi.hoisted(() => ({ owner: true, backup: vi.fn(), now: vi.fn() }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: mocks.owner, loading: false, logout: async () => {} }) }));
vi.mock("../src/api/client", async (orig) => {
  const real: any = await orig();
  return { ...real, api: { ...real.api, backupSettings: mocks.backup, backupNow: mocks.now } };
});

import { BackupSection } from "../src/pages/BackupSection";
import { resetSyncState } from "../src/shell/sync-state";

const fine = {
  enabled: true, snapshotAt: new Date(2026, 10, 4, 9, 30).getTime(), snapshotError: null, verifiedAt: null, verifyError: null,
  filesPending: 3, filesFailing: 0, fileError: null, problems: [],
  usage: null, usageError: null, usageLimit: 10 * 1024 ** 3,
};
const show = () => {
  const at = memoryLocation({ path: "/settings/backup" });
  render(<Router hook={at.hook}><BackupSection /></Router>);
};
const stamp = (t: number) => new Date(t).toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" });

beforeEach(() => {
  mocks.backup.mockResolvedValue(fine);
});
afterEach(() => { cleanup(); resetSyncState(); mocks.owner = true; for (const m of [mocks.backup, mocks.now]) m.mockReset(); });

describe("設定 › 同步與備份", () => {
  it("shows the backup's snapshot, check and files, and no Notion", async () => {
    show();
    const box = await screen.findByRole("group", { name: "備份" });
    expect(box.textContent).toContain(stamp(fine.snapshotAt));
    expect(within(box).getByText("還沒有成功過")).toBeTruthy();
    expect(within(box).getByText("3 個等待上傳")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Notion" })).toBeNull();
  });

  it("says what needs attention", async () => {
    mocks.backup.mockResolvedValue({ ...fine, verifyError: "integrity check failed", filesFailing: 1, fileError: "R2 PUT 403", problems: ["verify_failed", "files_failing"] });
    show();
    const alert = await screen.findByRole("alert", { name: "備份有問題" });
    expect(alert.textContent).toContain("還原測試失敗：integrity check failed");
    expect(alert.textContent).toContain("1 個檔案一直上傳不了：R2 PUT 403");
  });

  it("backs up now, and shows the new snapshot's time", async () => {
    show();
    const button = await screen.findByRole("button", { name: "立即備份" });
    let finish!: (v: unknown) => void;
    mocks.now.mockReturnValue(new Promise((ok) => { finish = ok; }));
    fireEvent.click(button);
    expect((screen.getByRole("button", { name: "備份中…" }) as HTMLButtonElement).disabled).toBe(true);
    const after = { ...fine, snapshotAt: new Date(2026, 10, 5, 18, 0).getTime(), filesPending: 0 };
    mocks.backup.mockResolvedValue(after);
    finish(after);
    expect(await screen.findByText("已備份。")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("group", { name: "備份" }).textContent).toContain(stamp(after.snapshotAt)));
    expect(screen.getByRole("button", { name: "立即備份" })).toBeTruthy();
  });

  it("says why a backup failed", async () => {
    show();
    mocks.now.mockResolvedValue({ ...fine, snapshotError: "R2 PUT 403", problems: ["snapshot_failed"] });
    fireEvent.click(await screen.findByRole("button", { name: "立即備份" }));
    expect((await screen.findByText("沒有備份成功：R2 PUT 403")).getAttribute("role")).toBe("alert");
  });

  it("cannot back up without R2, and says where it is set up", async () => {
    mocks.backup.mockResolvedValue({ ...fine, enabled: false });
    show();
    expect(await screen.findByText(/這台伺服器沒有設定備份到 Cloudflare R2，資料沒有任何備份/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "立即備份" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows how much of R2's free 10 GB the backup takes, and its parts", async () => {
    const MB = 1024 ** 2;
    mocks.backup.mockResolvedValue({ ...fine, usage: { at: Date.now() - 12 * 60_000, total: 1228 * MB, db: 317 * MB, snapshots: 635 * MB, files: 276 * MB, other: 0 } });
    show();
    const box = await screen.findByRole("group", { name: "R2 用量" });
    const bar = within(box).getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("12");
    expect(box.getAttribute("data-tone")).toBe("ok");
    expect(box.textContent).toContain("1.2 GB");
    expect(box.textContent).toContain("10 GB 免費額度");
    for (const part of ["持續備份 317 MB", "每日快照 635 MB", "圖片、書與影片 276 MB", "12 分鐘前量的"]) expect(box.textContent).toContain(part);
  });

  it("says the usage is still being measured, and why a measure failed", async () => {
    show();
    const box = await screen.findByRole("group", { name: "R2 用量" });
    expect(box.textContent).toContain("還在計算用量…");
    expect(within(box).queryByRole("progressbar")).toBeNull();
    cleanup();
    resetSyncState();
    const MB = 1024 ** 2;
    mocks.backup.mockResolvedValue({ ...fine, usage: { at: Date.now() - 3 * 3_600_000, total: 3 * MB, db: MB, snapshots: MB, files: MB, other: 0 }, usageError: "R2 LIST: 403 AccessDenied" });
    show();
    const failed = await screen.findByRole("group", { name: "R2 用量" });
    expect(within(failed).getByRole("alert").textContent).toBe("這次沒有量到用量：R2 LIST: 403 AccessDenied");
    expect(failed.textContent).toContain("上次量：3 小時前");
  });
});
