import { describe, it, expect } from "vitest";
import { fitPdfWords, fileStem, htmlNamesItself, uploadKind, uploadProblem, PDF_UPLOAD_MAX_BYTES, HTML_UPLOAD_MAX_BYTES } from "../src/reader/doc-upload";

describe("文件裡上傳檔案", () => {
  it("tells an HTML page or a PDF by its name, else its type", () => {
    expect(uploadKind({ name: "日報.HTML", type: "" })).toBe("html");
    expect(uploadKind({ name: "a.htm", type: "" })).toBe("html");
    expect(uploadKind({ name: "論文.pdf", type: "" })).toBe("pdf");
    expect(uploadKind({ name: "blob", type: "application/pdf" })).toBe("pdf");
    expect(uploadKind({ name: "blob", type: "text/html" })).toBe("html");
    expect(uploadKind({ name: "筆記.txt", type: "text/plain" })).toBeNull();
    expect(uploadKind({ name: "x.pdf.zip", type: "application/zip" })).toBeNull();
  });

  it("names a file by its name without the extension", () => {
    expect(fileStem("報告.final.pdf")).toBe("報告.final");
    expect(fileStem("C:\\docs\\年報.html")).toBe("年報");
    expect(fileStem(".pdf")).toBe(".pdf");
  });

  it("knows when a page names itself (its <title> or an <h1>)", () => {
    expect(htmlNamesItself("<title>日報</title><p>x</p>")).toBe(true);
    expect(htmlNamesItself("<body><h1> 標題 </h1></body>")).toBe(true);
    expect(htmlNamesItself("<title> </title><p>只有內文</p>")).toBe(false);
  });

  it("turns away other files, empty ones and ones too large, before sending them", () => {
    expect(uploadProblem({ name: "a.txt", type: "text/plain", size: 10 })).toBe("unsupported");
    expect(uploadProblem({ name: "a.pdf", type: "", size: 0 })).toBe("empty");
    expect(uploadProblem({ name: "a.pdf", type: "", size: PDF_UPLOAD_MAX_BYTES + 1 })).toBe("too_large");
    expect(uploadProblem({ name: "a.html", type: "", size: HTML_UPLOAD_MAX_BYTES + 1 })).toBe("too_large");
    expect(uploadProblem({ name: "a.html", type: "", size: 100 })).toBeNull();
  });

  it("keeps a PDF's words to what an article holds: whole pages, then part of the next", () => {
    expect(fitPdfWords(["一", "二"])).toBe("一\f二");
    const bytes = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length;
    // 3 bytes a character, and the quotes
    expect(fitPdfWords(["甲乙丙", "丁戊己"], 20)).toBe("甲乙丙\f丁戊");
    expect(bytes(fitPdfWords(["甲乙丙", "丁戊己"], 20))).toBeLessThanOrEqual(20);
    expect(fitPdfWords(["甲乙丙丁"], 8)).toBe("甲乙");
    expect(fitPdfWords(["甲乙丙", "丁"], 14)).toBe("甲乙丙");
  });
});
