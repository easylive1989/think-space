import { afterEach, describe, expect, it } from "vitest";
import { QUOTE_MAX, splitQuote, withQuote } from "../src/ask/quote";
import { closeAsk, openAsk, pageSelection, selectionSource, tidySelection } from "../src/shell/ask-launch";

describe("問 AI: the words selected on the page", () => {
  afterEach(() => { document.getSelection()?.removeAllRanges(); document.body.innerHTML = ""; closeAsk(); });

  it("goes after the owner's words as a quote, and reads back", () => {
    const sent = withQuote("這段在說什麼", "第一行\n\n第二行");
    expect(sent).toBe("這段在說什麼\n\n> 第一行\n>\n> 第二行");
    expect(splitQuote(sent)).toEqual({ said: "這段在說什麼", quote: "第一行\n\n第二行" });
    expect(withQuote("問", null)).toBe("問");
    expect(withQuote("問", "  ")).toBe("問");
    // a last paragraph that is not all quoted is the owner's
    expect(splitQuote("問\n\n> 引\n我說的")).toEqual({ said: "問\n\n> 引\n我說的", quote: null });
    expect(splitQuote("只有一段")).toEqual({ said: "只有一段", quote: null });
  });

  it("sends only the start of a long selection", () => {
    const long = "字".repeat(QUOTE_MAX + 500);
    const { quote } = splitQuote(withQuote("問", long));
    expect(quote).toBe(`${"字".repeat(QUOTE_MAX)}…`);
  });

  it("tidies blank space", () => {
    expect(tidySelection("  一 \n\n\n\n二\r\n三  ")).toBe("一\n\n二\n三");
  });

  it("reads the page's selection, not one in the dialog or a box", () => {
    document.body.innerHTML = `<p id="p">讀的這一段</p><dialog class="ask-dialog"><p id="d">對話框裡的</p></dialog>`;
    const pick = (id: string) => {
      const range = document.createRange();
      range.selectNodeContents(document.getElementById(id)!);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    };
    expect(pageSelection()).toBeNull();
    pick("p");
    expect(pageSelection()).toBe("讀的這一段");
    pick("d");
    expect(pageSelection()).toBeNull();
  });

  it("asks the pages that keep their words apart (a book's chapters) first", () => {
    const stop = selectionSource(() => " 書裡選的 ");
    expect(pageSelection()).toBe("書裡選的");
    stop();
    expect(pageSelection()).toBeNull();
  });

  it("is taken as the dialog opens, and a new opening takes it again", async () => {
    const { useAskLaunch } = await import("../src/shell/ask-launch");
    const { renderHook, act } = await import("@testing-library/react");
    const { result } = renderHook(() => useAskLaunch());
    act(() => openAsk(undefined, "選的"));
    expect(result.current.quote?.text).toBe("選的");
    const seq = result.current.quote!.seq;
    act(() => { closeAsk(); openAsk(undefined, "另一段"); });
    expect(result.current.quote).toEqual({ text: "另一段", seq: seq + 1 });
    act(() => { closeAsk(); openAsk(); });
    expect(result.current.quote).toBeNull();
    // an old /ask address quotes nothing
    act(() => { closeAsk(); openAsk("t1", "選的"); });
    expect(result.current.quote).toBeNull();
  });
});
