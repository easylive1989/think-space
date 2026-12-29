import { describe, it, expect } from "vitest";
import { guardEbookDocuments, sanitizeEbookDocument as sanitize } from "../src/books/epub-sanitize";

const sanitizeEbookDocument = (markup: string, type: Parameters<typeof sanitize>[1]) => sanitize(markup, type).markup;

const XHTML = "application/xhtml+xml";
const xhtml = (body: string, head = "") =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-TW">`
  + `<head><title>章</title>${head}</head><body>${body}</body></html>`;

describe("sanitizeBookDocument", () => {
  it("takes scripts, event handlers and script urls out of an XHTML chapter, keeping the rest", () => {
    const out = sanitizeEbookDocument(xhtml(
      `<section epub:type="chapter" class="c" id="ch1"><h1>第一章</h1>`
      + `<p onclick="top.x=1" style="color:red">內文 <a href="chap2.xhtml#p3">下一章</a> <a href="javascript:top.x=2">壞連結</a></p>`
      + `<img src="pic.png" alt="圖" onerror="top.x=3"/><script>top.x = 4;</script><script src="evil.js"></script>`
      + `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><script>top.x=5</script>`
      + `<a xlink:href="JaVaScRiPt:top.x=6"><text>svg</text></a><image xlink:href="cover.jpg"/></svg>`
      + `<iframe srcdoc="&lt;script&gt;top.x=7&lt;/script&gt;" src="other.xhtml"></iframe></section>`,
      `<meta http-equiv="refresh" content="0;url=https://evil.example/"/><base href="https://evil.example/"/><link rel="stylesheet" href="style.css"/>`,
    ), XHTML);
    for (const gone of ["<script", "onclick", "onerror", "javascript:", "JaVaScRiPt", "srcdoc", "http-equiv", "<base", "evil"]) {
      expect(out).not.toContain(gone);
    }
    for (const kept of ['xml:lang="zh-TW"', 'epub:type="chapter"', 'class="c"', 'id="ch1"',
      "<h1>第一章</h1>", 'href="chap2.xhtml#p3"', 'style="color:red"', 'src="pic.png"', 'alt="圖"', 'xlink:href="cover.jpg"',
      '<link rel="stylesheet" href="style.css"', "<text>svg</text>", 'src="other.xhtml"']) {
      expect(out).toContain(kept);
    }
    expect(new DOMParser().parseFromString(out, XHTML).querySelector("parsererror")).toBeNull();
  });

  it("catches script urls hidden behind whitespace and control characters", () => {
    const out = sanitizeEbookDocument(xhtml(
      `<a href="  &#x09;java&#x0A;script:top.x=1">一</a><a href="&#1;vbscript:top.x=2">二</a><a href="https://example.com/?q=javascript:x">三</a>`,
    ), XHTML);
    expect(out).not.toContain("top.x");
    expect(out).toContain('href="https://example.com/?q=javascript:x"');
    expect(out).toContain(">一</a>");
  });

  it("does the same for an HTML chapter and an SVG document", () => {
    const html = sanitizeEbookDocument(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body onload="top.x=1"><p ONCLICK="top.x=2">內文</p><script>top.x=3</script></body></html>`,
      "text/html",
    );
    expect(html).not.toMatch(/<script|onload|onclick/i);
    expect(html).toContain("內文");
    expect(html).toContain('charset="utf-8"');
    const svg = sanitizeEbookDocument(
      `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="top.x=1">`
      + `<script>top.x=2</script><image xlink:href="page.jpg"/><set attributeName="href" to="javascript:top.x=3"/></svg>`,
      "image/svg+xml",
    );
    expect(svg).not.toMatch(/<script|onload|javascript:/i);
    expect(svg).toContain('xlink:href="page.jpg"');
  });

  it("takes out SVG animations that would give an element a handler or a script url", () => {
    const out = sanitizeEbookDocument(xhtml(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">`
      + `<a><animate attributeName="href" values="#;javascript:top.x=1"/><text>一</text></a>`
      + `<rect><set attributeName="onclick" to="top.x=2"/><animate attributeName="x" values="0;10"/>`
      + `<animateTransform attributeName="transform" type="rotate" from="0" to="javascript:top.x=3"/></rect>`
      + `<circle><animate attributeName="r" values="1;2"/></circle></svg>`,
    ), XHTML);
    expect(out).not.toMatch(/javascript|onclick|animateTransform/i);
    expect(out).toContain('<animate attributeName="x" values="0;10"');
    expect(out).toContain('<animate attributeName="r" values="1;2"');
    expect(out).toContain("<text>一</text>");
  });

  it("reads a document that is not well-formed XML as HTML, with its scripts gone", () => {
    const out = sanitize(`<html><body><p>未閉合<script>top.x=1</script></body></html>`, XHTML);
    expect(out.markup).not.toContain("<script");
    expect(out.markup).toContain("未閉合");
    expect(out.type).toBe("text/html");
  });
});

describe("guardBookDocuments", () => {
  const load = async (target: EventTarget, data: unknown, type: string) => {
    const detail = { data, type };
    target.dispatchEvent(new CustomEvent("data", { detail }));
    return { data: await detail.data, type: await detail.type };
  };

  it("cleans every (X)HTML and SVG document foliate-js is about to show, and nothing else", async () => {
    const transformTarget = new EventTarget();
    guardEbookDocuments({ transformTarget });
    const chapter = await load(transformTarget, xhtml("<p>好</p><script>top.x=1</script>"), XHTML);
    expect(chapter.data).not.toContain("<script");
    expect(chapter.data).toContain("<p>好</p>");
    expect(chapter.type).toBe(XHTML);
    const html = await load(transformTarget, "<p onclick='x'>好</p>", "text/html");
    expect(html.data).not.toContain("onclick");
    // XHTML served as plain XML still builds elements that run
    for (const plain of ["application/xml", "text/xml"]) {
      expect((await load(transformTarget, xhtml("<p>好</p><script>top.x=1</script>"), plain)).data).not.toContain("<script");
    }
    const css = await load(transformTarget, "p { background: url('x.png') } /* <script> */", "text/css");
    expect(css.data).toBe("p { background: url('x.png') } /* <script> */");
    const blob = new Blob(["<script>"], { type: "image/png" });
    expect((await load(transformTarget, Promise.resolve(blob), "image/png")).data).toBe(blob);
  });

  it("passes a failed load on as data, with the type still answering (no unhandled rejection)", async () => {
    const transformTarget = new EventTarget();
    guardEbookDocuments({ transformTarget });
    const detail: { data: unknown; type: unknown } = { data: Promise.reject(new Error("missing chapter")), type: XHTML };
    transformTarget.dispatchEvent(new CustomEvent("data", { detail }));
    await expect(detail.data).rejects.toThrow("missing chapter");
    expect(await detail.type).toBe(XHTML);
  });
});
