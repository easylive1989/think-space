import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ArticleRecord } from "@think/shared";
import { ArticleEditor } from "../src/reader/ArticleEditor";

const mocks = vi.hoisted(() => ({ update: vi.fn(), upload: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<any>();
  return { ...mod, api: { ...mod.api, updateArticle: mocks.update, uploadImage: mocks.upload } };
});
const article: ArticleRecord = { id: "up1", title: "T", body: "原文", version: 1, createdAt: 1, updatedAt: 1 };
let sent: (ok: boolean) => void;

beforeEach(() => {
  localStorage.clear();
  // jsdom lays nothing out; the editor asks where the caret is
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  (Text.prototype as unknown as Element).getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  let version = 1;
  mocks.update.mockReset().mockImplementation(async (_id: string, patch: any) => ({ ...article, title: patch.title ?? "T", body: patch.body, version: ++version }));
  mocks.upload.mockReset().mockImplementation(() => new Promise((resolve, reject) => { sent = (ok) => (ok ? resolve({ id: "f1" }) : reject(new Error("no"))); }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function open() {
  const onDone = vi.fn();
  const view = render(<ArticleEditor article={article} onSaved={() => {}} onDone={onDone} onReload={() => {}} />);
  const pick = () => fireEvent.change(screen.getByLabelText("上傳圖片或影片"), { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
  const finish = () => fireEvent.click(screen.getByRole("button", { name: "完成" }));
  return { onDone, view, pick, finish };
}
const bodies = () => mocks.update.mock.calls.map((c) => c[1].body as string);

describe("a picture still uploading in the article's editor", () => {
  it("is waited for by 完成, and is in what is saved", async () => {
    const { onDone, pick, finish } = open();
    pick(); finish();
    await act(async () => {});
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => { sent(true); });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(bodies().at(-1)).toContain("![](/api/files/f1/display)");
  });

  it("that fails keeps the editor open to say so; 完成 again leaves without it", async () => {
    const { onDone, pick, finish } = open();
    pick(); finish();
    await act(async () => { sent(false); });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("is put at the article's end when another page was opened meanwhile, and closing the tab asks", async () => {
    const { pick, view } = open();
    pick();
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    view.unmount();
    await act(async () => { sent(true); });
    await waitFor(() => expect(bodies()).toEqual(["原文\n\n![](/api/files/f1/display)\n"]));
  });

  it("goes into the article's new editor when it was opened again meanwhile, so the two never conflict", async () => {
    const first = open();
    first.pick();
    first.view.unmount();
    const { onDone, finish } = open();
    await act(async () => { sent(true); });
    expect(mocks.update).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls.map((c) => c[1].base)).toEqual([1]);
    expect(bodies()[0]).toContain("![](/api/files/f1/display)");
  });
});

describe("a draft this device has no room for", () => {
  it("is not said to be kept", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    open();
    fireEvent.change(screen.getByRole("textbox", { name: "標題" }), { target: { value: "新標題" } });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("尚未存到伺服器 · 這台裝置存不下草稿，請按完成"));
  });
});

describe("完成 right after a save that is still on its way", () => {
  it("leaves once what was typed since is saved too", async () => {
    let answer!: () => void;
    mocks.update.mockImplementationOnce((_id: string, patch: any) => new Promise((r) => { answer = () => r({ ...article, title: patch.title, version: 2 }); }));
    const { onDone, finish } = open();
    const title = screen.getByRole("textbox", { name: "標題" });
    fireEvent.change(title, { target: { value: "一" } });
    fireEvent.keyDown(title, { key: "s", ctrlKey: true });
    fireEvent.change(title, { target: { value: "一二" } });
    finish();
    await act(async () => { answer(); });
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls.map((c) => c[1].title)).toEqual(["一", "一二"]);
  });
});
