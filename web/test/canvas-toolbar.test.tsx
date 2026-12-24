import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CanvasAddMenu, CanvasCardBar, CanvasNav, CanvasToolbar } from "../src/canvas/CanvasToolbar";

afterEach(cleanup);

const toolbar = (props: Partial<Parameters<typeof CanvasToolbar>[0]> = {}) => (
  <CanvasToolbar spaceName="書" onBack={() => {}} status={null} canEdit stickySelected={false}
    onAddSticky={() => {}} onColor={() => {}} cardFontSize={null} onFontSize={() => {}} cardAlign={null} onAlign={() => {}} canShowRelations={false}
    onToggleRelations={() => {}} onSearch={() => {}} onImageTitle={() => {}} onEmbedTitle={() => {}} onAddEmbed={() => {}} notice={null} {...props} />
);

describe("CanvasToolbar info", () => {
  it("opens and closes the info panel from an icon button beside search", () => {
    const onToggleInfo = vi.fn();
    render(toolbar({ onToggleInfo }));
    const info = screen.getByRole("button", { name: "資訊" });
    expect(info.querySelector("svg")).not.toBeNull();
    expect(info.getAttribute("title")).toBe("資訊");
    fireEvent.click(info);
    expect(onToggleInfo).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "被提到" })).toBeNull();
  });
});

describe("CanvasToolbar image title", () => {
  it("edits the selected image's title and commits on Enter", () => {
    const onImageTitle = vi.fn();
    render(toolbar({ imageTitle: "舊標題", onImageTitle }));
    const box = screen.getByRole("textbox", { name: "圖片標題" }) as HTMLInputElement;
    expect(box.value).toBe("舊標題");
    fireEvent.change(box, { target: { value: "新標題" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.blur(box);
    expect(onImageTitle).toHaveBeenCalledTimes(1);
    expect(onImageTitle).toHaveBeenCalledWith("新標題");
  });

  it("does not commit an unchanged title", () => {
    const onImageTitle = vi.fn();
    render(toolbar({ imageTitle: "同樣", onImageTitle }));
    fireEvent.blur(screen.getByRole("textbox", { name: "圖片標題" }));
    expect(onImageTitle).not.toHaveBeenCalled();
  });

  it("hides the field when no single image is selected", () => {
    render(toolbar({ imageTitle: null }));
    expect(screen.queryByRole("textbox", { name: "圖片標題" })).toBeNull();
  });

  it("shows notices as alerts", () => {
    render(toolbar({ notice: "圖片上傳失敗" }));
    expect(screen.getByRole("alert").textContent).toBe("圖片上傳失敗");
  });
});

describe("CanvasToolbar font size", () => {
  it("sets the font size of the selected cards", () => {
    const onFontSize = vi.fn();
    render(toolbar({ cardFontSize: 14, onFontSize }));
    fireEvent.click(screen.getByRole("button", { name: "字體大小 大" }));
    expect(onFontSize).toHaveBeenCalledWith(18);
  });

  it("marks the current size, and none when the selected cards differ", () => {
    const { rerender } = render(toolbar({ cardFontSize: 24 }));
    expect(screen.getByRole("button", { name: "字體大小 特大" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "字體大小 中" }).getAttribute("aria-pressed")).toBe("false");
    rerender(toolbar({ cardFontSize: "mixed" }));
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
  });

  it("hides the sizes when no card is selected or the canvas is read-only", () => {
    const { rerender } = render(toolbar({ cardFontSize: null }));
    expect(screen.queryByRole("button", { name: "字體大小 大" })).toBeNull();
    rerender(toolbar({ cardFontSize: 14, canEdit: false }));
    expect(screen.queryByRole("button", { name: "字體大小 大" })).toBeNull();
  });
});

describe("CanvasToolbar text alignment", () => {
  it("sets where the selected cards' text sits", () => {
    const onAlign = vi.fn();
    render(toolbar({ cardFontSize: 14, cardAlign: { textAlign: "left", verticalAlign: "top" }, onAlign }));
    fireEvent.click(screen.getByRole("button", { name: "水平置中" }));
    expect(onAlign).toHaveBeenLastCalledWith({ textAlign: "center" });
    fireEvent.click(screen.getByRole("button", { name: "置底" }));
    expect(onAlign).toHaveBeenLastCalledWith({ verticalAlign: "bottom" });
  });

  it("marks the current alignment, and none in a group where the selected cards differ", () => {
    render(toolbar({ cardFontSize: "mixed", cardAlign: { textAlign: "right", verticalAlign: "mixed" } }));
    expect(screen.getByRole("button", { name: "置右" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "置左" }).getAttribute("aria-pressed")).toBe("false");
    const vertical = screen.getByRole("group", { name: "垂直對齊" });
    expect(vertical.querySelector('[aria-pressed="true"]')).toBeNull();
  });

  it("hides the alignments when no card is selected or the canvas is read-only", () => {
    const { rerender } = render(toolbar({ cardAlign: null }));
    expect(screen.queryByRole("button", { name: "置左" })).toBeNull();
    rerender(toolbar({ cardFontSize: 14, cardAlign: { textAlign: "left", verticalAlign: "top" }, canEdit: false }));
    expect(screen.queryByRole("button", { name: "置左" })).toBeNull();
  });
});

describe("CanvasToolbar show all", () => {
  it("offers a way back to the whole space when given one", () => {
    const onShowAll = vi.fn();
    render(toolbar({ onShowAll }));
    fireEvent.click(screen.getByRole("button", { name: "顯示全部" }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });

  it("has no show-all button otherwise", () => {
    render(toolbar());
    expect(screen.queryByRole("button", { name: "顯示全部" })).toBeNull();
  });
});

describe("CanvasAddMenu", () => {
  const menu = () => {
    const h = { onAddSticky: vi.fn(), onAddEmbed: vi.fn(), onHighlights: vi.fn() };
    render(<CanvasAddMenu {...h} />);
    return h;
  };
  const open = () => fireEvent.click(screen.getByRole("button", { name: "新增卡片" }));

  it("is a ＋ that opens the card bar's choices, each with its icon, and highlights last", () => {
    menu();
    const plus = screen.getByRole("button", { name: "新增卡片" });
    expect(plus.getAttribute("aria-haspopup")).toBe("menu");
    expect(plus.querySelector("svg")).not.toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
    open();
    const items = screen.getAllByRole("menuitem");
    expect(items.map((b) => b.textContent)).toEqual(["新增便利貼", "嵌入網頁或影片", "畫線"]);
    for (const b of items) expect(b.querySelector("svg")).not.toBeNull();
  });

  it("adds each kind of card, opens the highlights, and closes after each", () => {
    const h = menu();
    const pick = (name: string) => {
      open();
      fireEvent.click(screen.getByRole("menuitem", { name }));
      expect(screen.queryByRole("menu")).toBeNull();
    };
    pick("新增便利貼");
    expect(h.onAddSticky).toHaveBeenCalledTimes(1);
    pick("嵌入網頁或影片");
    expect(h.onAddEmbed).toHaveBeenCalledTimes(1);
    pick("畫線");
    expect(h.onHighlights).toHaveBeenCalledTimes(1);
  });
});

describe("CanvasCardBar", () => {
  const bar = () => {
    const h = { onAddSticky: vi.fn(), onAddEmbed: vi.fn(), onHighlights: vi.fn() };
    render(<CanvasCardBar {...h} />);
    return h;
  };

  it("names each card with an icon and a word, after a small 卡片, and the highlights last", () => {
    bar();
    const group = screen.getByRole("group", { name: "卡片" });
    expect(group.textContent?.startsWith("卡片")).toBe(true);
    const buttons = [...group.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["便利貼", "嵌入", "畫線"]);
    for (const b of buttons) {
      expect(b.querySelector("svg")).not.toBeNull();
      // what is said out loud holds what is shown, so the button answers to its word
      expect(b.getAttribute("aria-label") ?? b.textContent).toContain(b.textContent);
      expect(b.getAttribute("title")).toBeTruthy();
    }
    expect(group.querySelector('[role="separator"]')).not.toBeNull();
  });

  it("adds each kind of card, and opens the highlights", () => {
    const h = bar();
    fireEvent.click(screen.getByRole("button", { name: "新增便利貼" }));
    expect(h.onAddSticky).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "嵌入網頁或影片" }));
    expect(h.onAddEmbed).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "畫線" }));
    expect(h.onHighlights).toHaveBeenCalledTimes(1);
  });
});

describe("buttons inside Excalidraw", () => {
  it("keep Space, Enter and Delete from the canvas, and let Escape through", () => {
    const onCanvasKey = vi.fn();
    render(
      <div onKeyDown={(e) => onCanvasKey(e.key)}>
        <CanvasCardBar onAddSticky={() => {}} onAddEmbed={() => {}} onHighlights={() => {}} />
        <CanvasNav onSearch={() => {}} onToggleInfo={() => {}} />
      </div>,
    );
    for (const name of ["新增便利貼", "搜尋"]) {
      for (const key of [" ", "Enter", "Backspace", "Delete", "Escape"]) fireEvent.keyDown(screen.getByRole("button", { name }), { key });
    }
    expect(onCanvasKey.mock.calls).toEqual([["Escape"], ["Escape"]]);
  });
});

describe("CanvasToolbar selection settings", () => {
  it("leaves them to Excalidraw's own panel when they are there", () => {
    render(toolbar({ cardFontSize: 14, settingsInPanel: true }));
    expect(screen.queryByRole("button", { name: "字體大小 小" })).toBeNull();
  });
});

describe("CanvasToolbar card buttons", () => {
  it("leaves them out while the card bar is in Excalidraw's footer", () => {
    render(toolbar({ cardBarInFooter: true }));
    expect(screen.queryByRole("button", { name: "新增卡片" })).toBeNull();
    expect(screen.queryByRole("button", { name: "新增便利貼" })).toBeNull();
    cleanup();
    // a phone: Excalidraw has no footer there, so they are under a ＋; a card from another space comes in through search
    const onHighlights = vi.fn();
    render(toolbar({ onHighlights }));
    expect(screen.queryByRole("button", { name: "新增便利貼" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "新增卡片" }));
    expect(screen.queryByRole("menuitem", { name: "其他白板的卡" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "畫線" }));
    expect(onHighlights).toHaveBeenCalledTimes(1);
    cleanup();
    // nor while reading
    render(toolbar({ canEdit: false }));
    expect(screen.queryByRole("button", { name: "新增卡片" })).toBeNull();
  });
});

describe("CanvasToolbar title", () => {
  it("shows neither back nor search when the page does not offer them (visitors)", () => {
    render(toolbar({ onBack: undefined, onSearch: undefined }));
    expect(screen.queryByRole("button", { name: "所有白板" })).toBeNull();
    expect(screen.queryByRole("button", { name: "搜尋" })).toBeNull();
    expect(screen.getByText("書")).toBeTruthy();
  });

  it("gives the owner the space's menu", () => {
    const onEditSpace = vi.fn(); const onCopyLink = vi.fn(); const onShowAll = vi.fn();
    render(toolbar({ groupName: "習慣", onEditSpace, onCopyLink, onShowAll }));
    const title = screen.getByRole("button", { name: /書/ });
    expect(title.getAttribute("title")).toBe("習慣 › 書");
    fireEvent.click(title);
    fireEvent.click(screen.getByRole("menuitem", { name: "複製連結" }));
    expect(onCopyLink).toHaveBeenCalledTimes(1);
    fireEvent.click(title);
    fireEvent.click(screen.getByRole("menuitem", { name: "顯示全部" }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
    fireEvent.click(title);
    fireEvent.click(screen.getByRole("menuitem", { name: "編輯白板…" }));
    expect(onEditSpace).toHaveBeenCalledTimes(1);
  });

  it("keeps the full space name on hover (a visitor's title) and a named back button", () => {
    render(toolbar({ spaceName: "一本名字很長的書" }));
    expect(screen.getByText("一本名字很長的書").getAttribute("title")).toBe("一本名字很長的書");
    expect(screen.getByRole("button", { name: "所有白板" })).toBeTruthy();
  });
});


describe("CanvasToolbar embeds", () => {
  it("adds an embed from a phone's ＋", () => {
    const onAddEmbed = vi.fn();
    render(toolbar({ onAddEmbed }));
    fireEvent.click(screen.getByRole("button", { name: "新增卡片" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "嵌入網頁或影片" }));
    expect(onAddEmbed).toHaveBeenCalled();
  });

  it("edits the selected embed's title", () => {
    const onEmbedTitle = vi.fn();
    render(toolbar({ embedTitle: "", onEmbedTitle }));
    const box = screen.getByRole("textbox", { name: "嵌入標題" });
    fireEvent.change(box, { target: { value: "書評" } });
    fireEvent.blur(box);
    expect(onEmbedTitle).toHaveBeenCalledWith("書評");
  });
});
