import { deflateRawSync } from "node:zlib";

/**
 * Books made on the spot for the scenarios: a PDF whose text is Chinese in a font the file does not embed (so the
 * reader must fetch pdf.js's CMaps to show and select it), and EPUBs (horizontal, vertical, or trying to run script).
 */

const utf16be = (s: string) => {
  const out: number[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      out.push(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    } else out.push(cp);
  }
  return out.map((u) => u.toString(16).padStart(4, "0")).join("").toUpperCase();
};
/** a PDF text string: UTF-16BE with its byte order mark */
const pdfText = (s: string) => `<FEFF${utf16be(s)}>`;

/** a small deterministic generator, so a fixture is the same bytes every run (the same sha256) unless salted */
function prng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x & 0xff;
  };
}

export interface PdfOptions {
  pages: number;
  title?: string;
  author?: string;
  /** lines of text on page n (1-based); by default a heading 第 n 頁 and a few sentences with 標記n */
  lines?: (n: number) => string[];
  /** bytes of noise image on every page, to make the file as big as a real one */
  fillerBytes?: number;
  /** outline entries: title and page */
  outline?: { title: string; page: number }[];
  /** changes the bytes (and so the sha256) without changing what is shown */
  salt?: string;
}

const SENTENCES = ["認知偏誤會讓我們高估自己的判斷", "系統一快速直覺，系統二緩慢理性", "定錨效應影響第一印象", "損失規避：失去的痛苦大於獲得的快樂"];
const defaultLines = (n: number) => [`第 ${n} 頁`, `${SENTENCES[n % 4]}。標記${n}。`, SENTENCES[(n + 1) % 4]!, `Page ${n} of the test book.`];

export function makePdf(opts: PdfOptions): Buffer {
  const objects: (string | Buffer)[] = [];
  const add = (body: string | Buffer) => { objects.push(body); return objects.length; };
  const ref = (n: number) => `${n} 0 R`;

  const catalog = add(""); // filled in last
  const pagesObj = add("");
  const fontDesc = add("<< /Type /FontDescriptor /FontName /MSung-Light /Flags 6 /FontBBox [-160 -249 1015 1071] "
    + "/ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>");
  const cidFont = add(`<< /Type /Font /Subtype /CIDFontType0 /BaseFont /MSung-Light /CIDSystemInfo << /Registry (Adobe) `
    + `/Ordering (CNS1) /Supplement 4 >> /FontDescriptor ${ref(fontDesc)} /DW 1000 >>`);
  const font = add(`<< /Type /Font /Subtype /Type0 /BaseFont /MSung-Light /Encoding /UniCNS-UCS2-H /DescendantFonts [${ref(cidFont)}] >>`);

  const random = prng(opts.pages * 7919 + (opts.salt ? [...opts.salt].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) : 0));
  const side = opts.fillerBytes ? Math.max(1, Math.floor(Math.sqrt(opts.fillerBytes))) : 0;

  const pageIds: number[] = [];
  for (let n = 1; n <= opts.pages; n++) {
    const lines = (opts.lines ?? defaultLines)(n);
    const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 24 : 16} Tf 72 ${760 - i * 32} Td <${utf16be(l)}> Tj ET`).join("\n");
    let xobject = "";
    let draw = "";
    if (side) {
      const pixels = Buffer.alloc(side * side);
      for (let i = 0; i < pixels.length; i++) pixels[i] = 200 + (random() % 56);
      const img = add(Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceGray /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`),
        pixels, Buffer.from("\nendstream"),
      ]));
      xobject = ` /XObject << /Im1 ${ref(img)} >>`;
      draw = "\nq 200 0 0 200 300 120 cm /Im1 Do Q";
    }
    const content = `${text}${draw}`;
    const contents = add(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${ref(pagesObj)} /MediaBox [0 0 595 842] `
      + `/Resources << /Font << /F1 ${ref(font)} >>${xobject} >> /Contents ${ref(contents)} >>`));
  }

  let outlines = "";
  if (opts.outline?.length) {
    const root = add("");
    const first = objects.length + 1;
    opts.outline.forEach((o, i) => {
      const id = first + i;
      add(`<< /Title ${pdfText(o.title)} /Parent ${ref(root)} /Dest [${ref(pageIds[o.page - 1]!)} /XYZ 0 842 0]`
        + `${i > 0 ? ` /Prev ${ref(id - 1)}` : ""}${i < opts.outline!.length - 1 ? ` /Next ${ref(id + 1)}` : ""} >>`);
    });
    objects[root - 1] = `<< /Type /Outlines /First ${ref(first)} /Last ${ref(first + opts.outline.length - 1)} /Count ${opts.outline.length} >>`;
    outlines = ` /Outlines ${ref(root)} /PageMode /UseOutlines`;
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${ref(pagesObj)}${outlines} >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map(ref).join(" ")}] /Count ${pageIds.length} >>`;
  const info = add(`<< /Title ${pdfText(opts.title ?? "測試用的書")}${opts.author ? ` /Author ${pdfText(opts.author)}` : ""}`
    + `${opts.salt ? ` /Keywords (${opts.salt})` : ""} /Producer (think-space e2e) >>`);

  const chunks: Buffer[] = [Buffer.from("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  let offset = chunks[0]!.length;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(offset);
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), typeof body === "string" ? Buffer.from(body, "latin1") : body, Buffer.from("\nendobj\n")]);
    chunks.push(chunk);
    offset += chunk.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${ref(catalog)} /Info ${ref(info)} >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

// --- zip (for EPUB) ---

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** a zip archive; the first entry is stored (as EPUB wants for mimetype), the rest deflated */
export function makeZip(entries: { name: string; data: Buffer | string; store?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const data = typeof e.data === "string" ? Buffer.from(e.data, "utf8") : e.data;
    const name = Buffer.from(e.name, "utf8");
    const store = e.store ?? false;
    const body = store ? data : deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(store ? 0 : 8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

export interface EpubOptions {
  title?: string;
  /** one author, or several (a dc:creator each) */
  author?: string | string[];
  chapters?: { title: string; paragraphs: string[] }[];
  /** 直排: vertical-rl text, pages turning right to left */
  vertical?: boolean;
  /** a chapter that tries to run script (inline, an event handler, and a script file); each sets top.__epubScript */
  withScript?: boolean;
  /** a PNG for the cover */
  cover?: Buffer;
  /** pictures in chapter 1, after its first paragraph: a figure with its caption, or a picture that is a link */
  figures?: { image: Buffer; caption?: string; alt?: string; link?: string }[];
  salt?: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function defaultChapters(count = 3, paragraphs = 30) {
  return Array.from({ length: count }, (_, c) => ({
    title: `第 ${c + 1} 章`,
    paragraphs: Array.from({ length: paragraphs }, (_, p) => `${SENTENCES[(c + p) % 4]}，這是第 ${c + 1} 章第 ${p + 1} 段。段落標記${c + 1}-${p + 1}。`),
  }));
}

export function makeEpub(opts: EpubOptions = {}): Buffer {
  const title = opts.title ?? "測試用的電子書";
  const chapters = opts.chapters ?? defaultChapters();
  const xhtml = (t: string, body: string, head = "") => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-TW" xml:lang="zh-TW">
<head><meta charset="UTF-8"/><title>${esc(t)}</title><link rel="stylesheet" type="text/css" href="style.css"/>${head}</head>
<body>${body}</body></html>`;

  const files: { name: string; data: Buffer | string; id: string; type: string; props?: string; spine?: boolean }[] = [];
  files.push({ name: "style.css", id: "css", type: "text/css",
    data: opts.vertical ? "html { writing-mode: vertical-rl; -webkit-writing-mode: vertical-rl; }\nbody { line-height: 1.8; }\n" : "body { line-height: 1.6; }\n" });
  files.push({ name: "nav.xhtml", id: "nav", type: "application/xhtml+xml", props: "nav",
    data: xhtml("目錄", `<nav epub:type="toc"><h1>目錄</h1><ol>${chapters.map((c, i) => `<li><a href="ch${i + 1}.xhtml">${esc(c.title)}</a></li>`).join("")}</ol></nav>`) });
  if (opts.cover) files.push({ name: "cover.png", id: "cover-img", type: "image/png", props: "cover-image", data: opts.cover });
  const figures = (opts.figures ?? []).map((f, i) => {
    files.push({ name: `figure${i + 1}.png`, id: `figure${i + 1}`, type: "image/png", data: f.image });
    const img = `<img src="figure${i + 1}.png" alt="${esc(f.alt ?? "")}"/>`;
    return `<figure>${f.link ? `<a href="${f.link}">${img}</a>` : img}${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ""}</figure>`;
  }).join("\n");
  chapters.forEach((c, i) => files.push({
    name: `ch${i + 1}.xhtml`, id: `ch${i + 1}`, type: "application/xhtml+xml", spine: true,
    data: xhtml(c.title, `<h1>${esc(c.title)}</h1>${c.paragraphs.map((p, j) => `<p>${esc(p)}</p>${i === 0 && j === 0 ? figures : ""}`).join("\n")}`),
  }));
  if (opts.withScript) {
    files.push({ name: "evil.js", id: "evil-js", type: "application/javascript", data: "top.__epubScript = 'file';" });
    files.push({
      name: "script.xhtml", id: "script", type: "application/xhtml+xml", props: "scripted", spine: true,
      data: xhtml("會跑 script 的章節",
        `<h1>會跑 script 的章節</h1><p>這一章試著執行 script。</p><img src="missing.png" alt="x" onerror="top.__epubScript = 'handler'"/>`
        + `<script>top.__epubScript = 'inline';</script>`,
        `<script src="evil.js"></script>`),
    });
  }

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="zh-TW">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:uuid:think-space-${opts.salt ?? "e2e"}</dc:identifier>
<dc:title>${esc(title)}</dc:title>${[opts.author ?? []].flat().map((a) => `<dc:creator>${esc(a)}</dc:creator>`).join("")}
<dc:language>zh-TW</dc:language>
<meta property="dcterms:modified">2026-10-31T00:00:00Z</meta>
${opts.cover ? `<meta name="cover" content="cover-img"/>` : ""}
</metadata>
<manifest>
${files.map((f) => `<item id="${f.id}" href="${f.name}" media-type="${f.type}"${f.props ? ` properties="${f.props}"` : ""}/>`).join("\n")}
</manifest>
<spine${opts.vertical ? ` page-progression-direction="rtl"` : ""}>
${files.filter((f) => f.spine).map((f) => `<itemref idref="${f.id}"/>`).join("\n")}
</spine>
</package>`;

  return makeZip([
    { name: "mimetype", data: "application/epub+zip", store: true },
    { name: "META-INF/container.xml", data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>` },
    { name: "OEBPS/content.opf", data: opf },
    ...files.map((f) => ({ name: `OEBPS/${f.name}`, data: f.data })),
  ]);
}
