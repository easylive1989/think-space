import { describe, it, expect } from "vitest";
import type { BackupView } from "@think/shared";
import { describeSyncLight } from "../src/shell/sync-light";

const saved = { status: "saved", lastSavedAt: 1 } as const;
const backup: BackupView = {
  enabled: true, snapshotAt: Date.UTC(2026, 10, 5, 3), snapshotError: null, verifiedAt: Date.UTC(2026, 10, 5, 3, 2), verifyError: null,
  filesPending: 0, filesFailing: 0, fileError: null, problems: [],
  usage: null, usageError: null, usageLimit: 10 * 1024 ** 3,
};
const base = { saves: [saved], backup, reachable: true };
const rows = (light: ReturnType<typeof describeSyncLight>, title: string) =>
  light.sections.find((s) => s.title === title)?.rows.map((r) => r.text);

describe("describeSyncLight", () => {
  it("is green when the canvas is saved and the backup is fine", () => {
    const light = describeSyncLight(base);
    expect(light.tone).toBe("ok");
    expect(light.label).toBe("已存到伺服器，也已備份");
    expect(rows(light, "白板")).toEqual(["已存到伺服器"]);
    expect(rows(light, "Cloudflare 備份")?.[0]).toBe("持續備份中");
  });

  it("has no canvas section where no canvas is open", () => {
    const light = describeSyncLight({ ...base, saves: [] });
    expect(light.tone).toBe("ok");
    expect(light.sections.map((s) => s.title)).toEqual(["Cloudflare 備份"]);
  });

  it("is busy while a change is on its way to the server", () => {
    const light = describeSyncLight({ ...base, saves: [{ status: "saving", dirty: 1 }] });
    expect(light).toMatchObject({ tone: "busy", label: "儲存中…" });
  });

  it("is red when the server did not take a change, with the retry countdown and why", () => {
    const light = describeSyncLight({ ...base, saves: [{ status: "error", dirty: 1, message: "0 network", retryInMs: 1500 }] });
    expect(light).toMatchObject({ tone: "error", label: "未儲存，2 秒後重試" });
    expect(rows(light, "白板")).toEqual(["未儲存，2 秒後重試", "0 network"]);
  });

  it("is red when saving stopped (signed out), saying what to do", () => {
    const light = describeSyncLight({ ...base, saves: [{ status: "blocked", dirty: 1, message: "登入已過期，請重新登入" }] });
    expect(light).toMatchObject({ tone: "error", label: "登入已過期，請重新登入" });
  });

  it("is yellow for elements the server refused", () => {
    expect(describeSyncLight({ ...base, saves: [{ ...saved, warning: "有 1 個元素無法儲存" }] }))
      .toMatchObject({ tone: "warn", label: "有 1 個元素無法儲存" });
  });

  it("shows the worst of several open canvases", () => {
    const light = describeSyncLight({ ...base, saves: [saved, { status: "blocked", dirty: 1, message: "白板已被刪除" }, { status: "saving", dirty: 1 }] });
    expect(light).toMatchObject({ tone: "error", label: "白板已被刪除" });
  });

  it("is yellow when this server does not back up to R2", () => {
    const light = describeSyncLight({ ...base, backup: { ...backup, enabled: false } });
    expect(light).toMatchObject({ tone: "warn", label: "沒有設定備份到 Cloudflare R2" });
  });

  it("is red with the backup's problems", () => {
    const light = describeSyncLight({ ...base, backup: { ...backup, problems: ["snapshot_failed", "files_failing"], snapshotError: "403", filesFailing: 2, fileError: "timeout" } });
    expect(light).toMatchObject({ tone: "error", label: "每日快照失敗：403" });
    expect(rows(light, "Cloudflare 備份")).toEqual(["每日快照失敗：403", "2 個檔案一直上傳不了：timeout"]);
  });

  it("counts files still waiting for R2 without turning yellow", () => {
    const light = describeSyncLight({ ...base, backup: { ...backup, filesPending: 3 } });
    expect(light.tone).toBe("ok");
    expect(rows(light, "Cloudflare 備份")).toContain("圖片與書：3 個等待上傳");
  });

  it("is yellow when it cannot read the server's state", () => {
    expect(describeSyncLight({ ...base, backup: null, reachable: false }))
      .toMatchObject({ tone: "warn", label: "讀不到伺服器的狀態" });
  });

  it("is grey before the first read", () => {
    expect(describeSyncLight({ ...base, backup: null }).tone).toBe("busy");
  });

  it("has no Notion section any more", () => {
    expect(describeSyncLight(base).sections.map((s) => s.title)).toEqual(["白板", "Cloudflare 備份"]);
  });
});
