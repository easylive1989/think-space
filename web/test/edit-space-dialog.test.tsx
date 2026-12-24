import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SpaceRecord } from "@think/shared";
import { EditSpaceDialog } from "../src/pages/EditSpaceDialog";

const spaceApi = vi.hoisted(() => ({ update: vi.fn(), upload: vi.fn(), remove: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, updateSpace: spaceApi.update, uploadImage: spaceApi.upload, deleteSpace: spaceApi.remove } };
});

const COVER = "AAAAAAAAAAAAAAAAAAAAAA";
const NEW_COVER = "BBBBBBBBBBBBBBBBBBBBBB";
const space = (patch: Partial<SpaceRecord> = {}): SpaceRecord =>
  ({ id: "s1", name: "原子習慣", createdAt: 0, updatedAt: 0, ...patch });

beforeEach(() => {
  // jsdom has no object URLs
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); spaceApi.update.mockReset(); spaceApi.upload.mockReset(); spaceApi.remove.mockReset(); });

const save = () => fireEvent.click(screen.getByRole("button", { name: "儲存" }));

describe("EditSpaceDialog", () => {
  it("starts from the space's name and cover", () => {
    render(<EditSpaceDialog space={space({ coverFileId: COVER })} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "編輯白板" })).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "名稱" }) as HTMLInputElement).value).toBe("原子習慣");
    expect(screen.queryByRole("radio", { name: /公開|隱藏/ })).toBeNull();
    expect(screen.getByRole("img", { name: "封面預覽" }).getAttribute("src")).toBe(`/api/files/${COVER}/thumb`);
  });

  it("saves the name without touching the cover", async () => {
    spaceApi.update.mockResolvedValue(space({ name: "新名字" }));
    const onSaved = vi.fn();
    render(<EditSpaceDialog space={space({ coverFileId: COVER })} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "  新名字 " } });
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spaceApi.update).toHaveBeenCalledWith("s1", { name: "新名字" });
    expect(spaceApi.upload).not.toHaveBeenCalled();
  });

  it("uploads a chosen image on save and makes it the cover", async () => {
    spaceApi.upload.mockResolvedValue({ id: NEW_COVER, width: 300, height: 400 });
    spaceApi.update.mockResolvedValue(space({ coverFileId: NEW_COVER }));
    const onSaved = vi.fn();
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={onSaved} />);
    const file = new File(["x"], "cover.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("選擇封面圖片"), { target: { files: [file] } });
    expect(screen.getByRole("img", { name: "封面預覽" }).getAttribute("src")).toBe("blob:preview");
    // nothing is uploaded until the change is saved
    expect(spaceApi.upload).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spaceApi.upload).toHaveBeenCalledWith(file);
    expect(spaceApi.update).toHaveBeenCalledWith("s1", { coverFileId: NEW_COVER });
  });

  it("removes the cover", async () => {
    spaceApi.update.mockResolvedValue(space());
    const onSaved = vi.fn();
    render(<EditSpaceDialog space={space({ coverFileId: COVER })} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("button", { name: "移除封面" }));
    expect(screen.queryByRole("img", { name: "封面預覽" })).toBeNull();
    expect(screen.queryByRole("button", { name: "移除封面" })).toBeNull();
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spaceApi.update).toHaveBeenCalledWith("s1", { coverFileId: null });
  });

  it("stays open with a message when saving fails", async () => {
    spaceApi.upload.mockRejectedValue(new Error("unsupported"));
    const onSaved = vi.fn();
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("選擇封面圖片"), { target: { files: [new File(["x"], "a.txt")] } });
    save();
    await screen.findByText("儲存失敗，請再試一次");
    expect(spaceApi.update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("can't be saved without a name, and closes on Escape or cancel", () => {
    const onClose = vi.fn();
    render(<EditSpaceDialog space={space()} onClose={onClose} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "  " } });
    expect((screen.getByRole("button", { name: "儲存" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("moves the space to another group, or out of its group", async () => {
    const groups = [{ id: "g2", name: "商業", createdAt: 0, updatedAt: 0 }, { id: "g1", name: "小說", createdAt: 0, updatedAt: 0 }];
    spaceApi.update.mockResolvedValue(space({ groupId: "g2" }));
    const onSaved = vi.fn();
    render(<EditSpaceDialog space={space({ groupId: "g1" })} groups={groups} onClose={vi.fn()} onSaved={onSaved} />);
    const select = screen.getByRole("combobox", { name: "分組" }) as HTMLSelectElement;
    expect(select.value).toBe("g1");
    expect([...select.options].map((o) => o.text)).toEqual(["無", "小說", "商業"]);
    fireEvent.change(select, { target: { value: "g2" } });
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spaceApi.update).toHaveBeenCalledWith("s1", { groupId: "g2" });

    cleanup();
    spaceApi.update.mockClear();
    render(<EditSpaceDialog space={space({ groupId: "g1" })} groups={groups} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "分組" }), { target: { value: "" } });
    save();
    await waitFor(() => expect(spaceApi.update).toHaveBeenCalledWith("s1", { groupId: null }));
  });

  it("has no group choice when there are no groups", () => {
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByRole("combobox", { name: "分組" })).toBeNull();
  });

  it("deletes the space after asking", async () => {
    spaceApi.remove.mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const onDeleted = vi.fn();
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={onDeleted} />);
    const del = () => fireEvent.click(screen.getByRole("button", { name: "刪除白板" }));
    del();
    expect(confirm).toHaveBeenCalledWith("刪除「原子習慣」？它會連同上面的卡片移到垃圾桶，30 天內可以在「設定 › 垃圾桶」還原。");
    expect(spaceApi.remove).not.toHaveBeenCalled();
    del();
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(spaceApi.remove).toHaveBeenCalledWith("s1");
  });

  it("stays open with a message when deleting fails", async () => {
    spaceApi.remove.mockRejectedValue(new Error("down"));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onDeleted = vi.fn();
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={onDeleted} />);
    fireEvent.click(screen.getByRole("button", { name: "刪除白板" }));
    expect((await screen.findByRole("alert")).textContent).toBe("刪除失敗，請再試一次");
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("offers no 刪除 without onDeleted", () => {
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "刪除白板" })).toBeNull();
  });

  it("saves through the caller when given a way to (the canvas keeps its revision watch informed)", async () => {
    const saved = space({ name: "新名字" });
    const custom = vi.fn().mockResolvedValue(saved);
    const onSaved = vi.fn();
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={onSaved} save={custom} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "新名字" } });
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(custom).toHaveBeenCalledWith({ name: "新名字" });
    expect(spaceApi.update).not.toHaveBeenCalled();
  });

  it("sends only what was changed in it, so it never writes back what another tab changed meanwhile", async () => {
    spaceApi.update.mockResolvedValue(space({ name: "新名字" }));
    const onSaved = vi.fn();
    // this tab still thinks the space is in a group; another took it out
    render(<EditSpaceDialog space={space({ groupId: "g1" })} onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "新名字" } });
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spaceApi.update).toHaveBeenCalledWith("s1", { name: "新名字" });
  });

  it("keeps its keys from the canvas under it, where Delete would remove the selected cards", () => {
    const onDocumentKey = vi.fn();
    document.addEventListener("keydown", onDocumentKey);
    document.addEventListener("keyup", onDocumentKey);
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={vi.fn()} />);
    const radio = screen.getByRole("textbox", { name: "名稱" });
    fireEvent.keyDown(radio, { key: "Delete" });
    fireEvent.keyUp(radio, { key: "Delete" });
    fireEvent.keyDown(screen.getByRole("button", { name: "取消" }), { key: "ArrowLeft" });
    expect(onDocumentKey).not.toHaveBeenCalled();
    document.removeEventListener("keydown", onDocumentKey);
    document.removeEventListener("keyup", onDocumentKey);
  });

  it("hands focus back to what had it before it opened", () => {
    render(<button>編輯</button>);
    const opener = screen.getByRole("button", { name: "編輯" });
    opener.focus();
    const { unmount } = render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "名稱" }));
    unmount();
    expect(document.activeElement).toBe(opener);
  });

  it("asks nothing of the server when nothing was changed", async () => {
    const onSaved = vi.fn();
    render(<EditSpaceDialog space={space()} onClose={vi.fn()} onSaved={onSaved} />);
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(space()));
    expect(spaceApi.update).not.toHaveBeenCalled();
  });
});
