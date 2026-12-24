import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GroupDialog } from "../src/pages/GroupDialog";

const groupApi = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, createGroup: groupApi.create, updateGroup: groupApi.update, deleteGroup: groupApi.remove } };
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); groupApi.create.mockReset(); groupApi.update.mockReset(); groupApi.remove.mockReset(); });
const g = { id: "g1", name: "小說", createdAt: 0, updatedAt: 0 };

describe("GroupDialog", () => {
  it("creates a group with the trimmed name", async () => {
    groupApi.create.mockResolvedValue(g);
    const onSaved = vi.fn();
    render(<GroupDialog onClose={vi.fn()} onSaved={onSaved} />);
    expect(screen.getByRole("dialog", { name: "新增分組" })).toBeTruthy();
    const name = screen.getByRole("textbox", { name: "名稱" });
    expect(document.activeElement).toBe(name);
    expect((screen.getByRole("button", { name: "建立" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(name, { target: { value: "  小說 " } });
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(g));
    expect(groupApi.create).toHaveBeenCalledWith("小說");
  });

  it("renames an existing group", async () => {
    groupApi.update.mockResolvedValue({ ...g, name: "文學" });
    const onSaved = vi.fn();
    render(<GroupDialog group={g} onClose={vi.fn()} onSaved={onSaved} />);
    expect(screen.getByRole("dialog", { name: "編輯分組" })).toBeTruthy();
    const name = screen.getByRole("textbox", { name: "名稱" }) as HTMLInputElement;
    expect(name.value).toBe("小說");
    fireEvent.change(name, { target: { value: "文學" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(groupApi.update).toHaveBeenCalledWith("g1", { name: "文學" });
  });

  it("stays open with a message when saving fails, and closes on Escape", async () => {
    groupApi.create.mockRejectedValue(new Error("down"));
    const onClose = vi.fn();
    render(<GroupDialog onClose={onClose} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "小說" } });
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("deletes an existing group after asking", async () => {
    groupApi.remove.mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const onDeleted = vi.fn();
    render(<GroupDialog group={g} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={onDeleted} />);
    const del = () => fireEvent.click(screen.getByRole("button", { name: "刪除分組" }));
    del();
    expect(confirm).toHaveBeenCalledWith("刪除分組「小說」？裡面的白板會移到未分組。");
    expect(groupApi.remove).not.toHaveBeenCalled();
    del();
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(groupApi.remove).toHaveBeenCalledWith("g1");
  });

  it("stays open with a message when deleting fails", async () => {
    groupApi.remove.mockRejectedValue(new Error("down"));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onDeleted = vi.fn();
    render(<GroupDialog group={g} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={onDeleted} />);
    fireEvent.click(screen.getByRole("button", { name: "刪除分組" }));
    expect((await screen.findByRole("alert")).textContent).toBe("刪除失敗，請再試一次");
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("offers no 刪除 when creating a group", () => {
    render(<GroupDialog onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "刪除分組" })).toBeNull();
  });
});
