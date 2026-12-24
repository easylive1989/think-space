import { describe, it, expect } from "vitest";
import { WRITE_ATTACH_MAX_BYTES, WRITE_MAX_ATTACHMENTS, WRITE_PDF_MAX_BYTES } from "@think/shared";
import { attachFiles, readAttachment, type Attached } from "../src/reader/ai/attachments";

const file = (parts: BlobPart[], name: string, type = "") => new File(parts, name, { type });
const pdfBytes = (n: number) => { const b = new Uint8Array(n); b.set(new TextEncoder().encode("%PDF-1.4")); return b; };

describe("files attached to 文章 AI", () => {
  it("reads a PDF as it is, by its type or its name", async () => {
    for (const f of [file([pdfBytes(20)], "a.pdf", "application/pdf"), file([pdfBytes(20)], "b.PDF")]) {
      const r = await readAttachment(f);
      expect(r.ok && r.file.attachment).toMatchObject({ kind: "pdf", name: f.name });
      if (r.ok && r.file.attachment.kind === "pdf") expect(atob(r.file.attachment.base64).startsWith("%PDF")).toBe(true);
    }
  });

  it("reads a text file's words, by its type or its name", async () => {
    for (const f of [file(["中文\n第二行"], "a.txt", "text/plain"), file(["# 標題"], "b.md"), file(["a,b"], "c.csv", "text/csv"), file(["{}"], "d.json", "application/json")]) {
      const r = await readAttachment(f);
      expect(r.ok && r.file.attachment, f.name).toMatchObject({ kind: "text", name: f.name });
    }
    const r = await readAttachment(file(["中文\n第二行"], "a.txt", "text/plain"));
    expect(r.ok && r.file.attachment).toEqual({ kind: "text", name: "a.txt", text: "中文\n第二行" });
  });

  it("says why it does not take a file", async () => {
    expect(await readAttachment(file(["PK"], "a.zip", "application/zip"))).toEqual({ ok: false, why: "不能附 a.zip（只收圖片、PDF、文字檔）" });
    expect(await readAttachment(file(["a\u0000b"], "a.txt", "text/plain"))).toEqual({ ok: false, why: "a.txt 不是文字檔" });
    expect(await readAttachment(file(["x".repeat(100_001)], "a.txt", "text/plain"))).toEqual({ ok: false, why: "a.txt 太長了（文字檔最多 100,000 字）" });
    expect(await readAttachment(file([pdfBytes(WRITE_PDF_MAX_BYTES + 1)], "big.pdf", "application/pdf"))).toEqual({ ok: false, why: "big.pdf 太大了（PDF 最多 10 MB）" });
    expect(await readAttachment(file(["not a pdf"], "fake.pdf", "application/pdf"))).toEqual({ ok: false, why: "fake.pdf 打不開" });
  });

  it("keeps at most five, and all of them within the size", async () => {
    const text = (name: string): Attached => ({ attachment: { kind: "text", name, text: "x" }, bytes: 1 });
    const read = async (f: File) => ({ ok: true as const, file: text(f.name) });
    const five = Array.from({ length: WRITE_MAX_ATTACHMENTS - 1 }, (_, i) => text(`${i}`));
    const added = await attachFiles(five, [file(["a"], "a.txt"), file(["b"], "b.txt")], read);
    expect(added.files.map((f) => f.attachment.name)).toEqual(["0", "1", "2", "3", "a.txt"]);
    expect(added.notices).toEqual(["一次最多 5 個檔案"]);
    const big: Attached = { attachment: { kind: "pdf", name: "big.pdf", base64: "" }, bytes: WRITE_ATTACH_MAX_BYTES - 1 };
    const full = await attachFiles([big], [file(["ab"], "c.txt")], async (f) => ({ ok: true, file: { ...text(f.name), bytes: 2 } }));
    expect(full).toEqual({ files: [big], notices: ["c.txt 放不下了（附件加起來最多 20 MB）"] });
    const refused = await attachFiles([], [file(["PK"], "a.zip")], readAttachment);
    expect(refused).toEqual({ files: [], notices: ["不能附 a.zip（只收圖片、PDF、文字檔）"] });
  });
});
