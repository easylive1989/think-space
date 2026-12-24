import { describe, it, expect } from "vitest";
import { Editor } from "@tiptap/core";
import { stickyExtensions, stickyToDoc, docToSticky } from "../src/cards/sticky-doc";

const roundTrip = (text: string) => {
  const editor = new Editor({ extensions: stickyExtensions(), content: stickyToDoc(text) });
  try { return docToSticky(editor.state.doc); } finally { editor.destroy(); }
};

const SAME = [
  "",
  "重點",
  "第一行\n第二行\n\n空一行之後",
  "  前後空白  與  兩個空格 ",
  "看 [[c1|另一張]] 與 [[s-2|書名]]",
  "{{red|股票市場}}表現不佳\n是更好的{{blue|投資工具}}",
  "{{green|見 [[c1|另一張]] 這裡}}",
  "**不是粗體** # 不是標題 - 不是清單 <b>不是 HTML</b> `x`",
  "{{foo|不是顏色}} {{red|}} {{ red|x}}",
  "=={yellow}重點==與 =={pink}{{red|紅字粉底}}== 見 =={green}[[c1|另一張]] 這裡==",
  "=={foo}不是底色== a == b =={yellow}==",
];

describe("sticky backgrounds (文字底色)", () => {
  it("writes a background around a color, whichever was written first", () => {
    expect(roundTrip("{{red|紅=={gray}灰底==}}")).toBe("{{red|紅}}=={gray}{{red|灰底}}==");
  });

  it("gives the selection a background and takes it off again", () => {
    const editor = new Editor({ extensions: stickyExtensions(), content: stickyToDoc("股票市場表現") });
    editor.chain().setTextSelection({ from: 1, to: 5 }).setTextBackground("yellow").run();
    expect(docToSticky(editor.state.doc)).toBe("=={yellow}股票市場==表現");
    editor.chain().setTextSelection({ from: 3, to: 5 }).setTextColor("red").run();
    expect(docToSticky(editor.state.doc)).toBe("=={yellow}股票{{red|市場}}==表現");
    editor.chain().setTextSelection({ from: 1, to: 7 }).unsetTextBackground().run();
    expect(docToSticky(editor.state.doc)).toBe("股票{{red|市場}}表現");
    editor.destroy();
  });

  it("keeps a typed = or == from ending the background early", () => {
    const editor = new Editor({ extensions: stickyExtensions(), content: stickyToDoc("=={blue}ab==") });
    editor.chain().setTextSelection(2).insertContent("==").run();
    editor.chain().setTextSelection(5).insertContent("=").run();
    const text = docToSticky(editor.state.doc);
    expect(text).toBe("=={blue}a＝＝b＝==");
    expect(roundTrip(text)).toBe(text);
    editor.destroy();
  });
});

describe("sticky document", () => {
  it.each(SAME)("round-trips %j unchanged", (text) => {
    expect(roundTrip(text)).toBe(text);
  });

  it("colors the selection and writes it back as markers", () => {
    const editor = new Editor({ extensions: stickyExtensions(), content: stickyToDoc("股票市場表現\n第二行") });
    editor.chain().setTextSelection({ from: 1, to: 5 }).setTextColor("red").run();
    expect(docToSticky(editor.state.doc)).toBe("{{red|股票市場}}表現\n第二行");
    editor.destroy();
  });

  it("writes line breaks (Shift+Enter, pasted <br>) as new lines", () => {
    const editor = new Editor({ extensions: stickyExtensions(), content: "<p>第一行<br>第二行</p>" });
    expect(docToSticky(editor.state.doc)).toBe("第一行\n第二行");
    editor.destroy();
  });

  it("keeps a colored span from ending early", () => {
    const editor = new Editor({ extensions: stickyExtensions(), content: stickyToDoc("a}}b") });
    editor.chain().selectAll().setTextColor("red").run();
    expect(docToSticky(editor.state.doc)).toBe("{{red|a｝｝b}}");
    editor.destroy();
  });
});
