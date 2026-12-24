import { describe, it, expect } from "vitest";
import type { BackupView } from "@think/shared";
import { describeUsage, sizeText } from "../src/pages/backup-usage";

const GB = 1024 ** 3, MB = 1024 ** 2;
const view = (over: Partial<BackupView>): BackupView => ({
  enabled: true, snapshotAt: null, snapshotError: null, verifiedAt: null, verifyError: null,
  filesPending: 0, filesFailing: 0, fileError: null, problems: [], usage: null, usageError: null, usageLimit: 10 * GB, ...over,
});
const usage = (db: number, snapshots: number, files: number, at = 0) => ({ at, total: db + snapshots + files, db, snapshots, files, other: 0 });

describe("sizeText", () => {
  it("writes bytes in the largest unit that keeps them readable", () => {
    expect(sizeText(0)).toBe("0 B");
    expect(sizeText(900)).toBe("900 B");
    expect(sizeText(12 * 1024)).toBe("12 KB");
    expect(sizeText(317 * MB + 5)).toBe("317 MB");
    expect(sizeText(1.234 * GB)).toBe("1.23 GB");
    expect(sizeText(10 * GB)).toBe("10 GB");
  });
});

describe("describeUsage", () => {
  it("is nothing without R2", () => {
    expect(describeUsage(view({ enabled: false }))).toBeNull();
  });

  it("is still being measured before the first measure", () => {
    expect(describeUsage(view({}))).toEqual({ measured: false, error: null });
    expect(describeUsage(view({ usageError: "R2 LIST: 403" }))).toEqual({ measured: false, error: "R2 LIST: 403" });
  });

  it("shows the share of the free 10 GB and its parts", () => {
    const look = describeUsage(view({ usage: usage(317 * MB, 635 * MB, 276 * MB) }));
    expect(look).toMatchObject({ measured: true, tone: "ok", percent: 12, used: "1.2 GB", limit: "10 GB", note: null, error: null });
    if (!look?.measured) throw new Error();
    expect(look.parts.map((p) => [p.label, p.size])).toEqual([["持續備份", "317 MB"], ["每日快照", "635 MB"], ["圖片、書與影片", "276 MB"]]);
    expect(look.parts.reduce((sum, p) => sum + p.width, 0)).toBeCloseTo(12, 0);
  });

  it("warns past 80%, and is red past the free 10 GB, saying by how much", () => {
    const warn = describeUsage(view({ usage: usage(1 * GB, 4.6 * GB, 3.3 * GB) }));
    expect(warn).toMatchObject({ tone: "warn", percent: 89, note: "快用完免費額度了。超過 10 GB 的部分每 GB 每月約 US$0.015。" });
    const over = describeUsage(view({ usage: usage(1 * GB, 5.6 * GB, 3.8 * GB) }));
    expect(over).toMatchObject({ tone: "over", percent: 104, note: "已超過免費額度 0.4 GB，超出的部分每 GB 每月約 US$0.015。" });
    if (!over?.measured) throw new Error();
    expect(over.parts.reduce((sum, p) => sum + p.width, 0)).toBeCloseTo(100, 5);
  });

  it("shows the other accounts' backups as their own part once there are any (多帳號)", () => {
    expect(describeUsage(view({ usage: usage(MB, MB, MB) }))!).toMatchObject({ parts: [{ key: "db" }, { key: "snapshots" }, { key: "files" }] });
    const look = describeUsage(view({ usage: { ...usage(MB, MB, MB), total: 3 * MB + 2 * GB, accounts: 2 * GB } }));
    if (!look?.measured) throw new Error();
    expect(look.parts.map((p) => [p.label, p.size])).toEqual([["持續備份", "1 MB"], ["每日快照", "1 MB"], ["圖片、書與影片", "1 MB"], ["其他帳號", "2 GB"]]);
    expect(look.parts.at(-1)!.width).toBeCloseTo(20, 0);
  });

  it("on another account, is its own usage alone: no free storage, no bar, no warning", () => {
    const look = describeUsage(view({ usageLimit: null, usage: usage(11 * GB, MB, MB) }));
    expect(look).toMatchObject({ measured: true, tone: "ok", percent: null, limit: null, used: "11.0 GB", note: null });
    if (!look?.measured) throw new Error();
    expect(look.parts.every((p) => p.width === 0)).toBe(true);
  });

  it("keeps the last numbers when a measure failed, saying why", () => {
    expect(describeUsage(view({ usage: usage(MB, MB, MB), usageError: "R2 LIST: 403 AccessDenied" })))
      .toMatchObject({ measured: true, used: "3 MB", error: "R2 LIST: 403 AccessDenied" });
  });
});
