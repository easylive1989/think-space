import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NewSpaceDialog } from "../src/pages/NewSpaceDialog";

const spaceApi = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api, createSpace: spaceApi.create, updateSpace: spaceApi.update } };
});

const space = () => ({ id: "s1", name: "原子習慣", createdAt: 0, updatedAt: 0 });

afterEach(() => { cleanup(); spaceApi.create.mockReset(); spaceApi.update.mockReset(); localStorage.clear(); });

describe("NewSpaceDialog", () => {
  it("opens focused on the book name and can't be created without one", () => {
    render(<NewSpaceDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "新增白板" })).toBeTruthy();
    const name = screen.getByRole("textbox", { name: "名稱" });
    expect(document.activeElement).toBe(name);
    expect((screen.getByRole("button", { name: "建立" }) as HTMLButtonElement).disabled).toBe(true);
    // nothing is public: there is no choice of who sees it
    expect(screen.queryByRole("radio", { name: /隱藏|公開/ })).toBeNull();
  });

  it("creates a space with the trimmed name", async () => {
    spaceApi.create.mockResolvedValue(space());
    const onCreated = vi.fn();
    render(<NewSpaceDialog onClose={vi.fn()} onCreated={onCreated} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "  原子習慣 " } });
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(space()));
    expect(spaceApi.create).toHaveBeenCalledWith("原子習慣");
    expect(spaceApi.update).not.toHaveBeenCalled();
  });

  it("creates the space in the group it was opened for", async () => {
    spaceApi.create.mockResolvedValue(space());
    spaceApi.update.mockResolvedValue({ ...space(), groupId: "g1" });
    const onCreated = vi.fn();
    render(<NewSpaceDialog group={{ id: "g1", name: "習慣", createdAt: 0, updatedAt: 0 }} onClose={vi.fn()} onCreated={onCreated} />);
    expect(screen.getByRole("dialog", { name: "新增白板到「習慣」" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "原子習慣" } });
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ ...space(), groupId: "g1" }));
    expect(spaceApi.update).toHaveBeenCalledTimes(1);
    expect(spaceApi.update).toHaveBeenCalledWith("s1", { groupId: "g1" });
  });

  it("stays open with a message when creating fails", async () => {
    spaceApi.create.mockRejectedValue(new Error("offline"));
    const onCreated = vi.fn();
    render(<NewSpaceDialog onClose={vi.fn()} onCreated={onCreated} />);
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "原子習慣" } });
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await screen.findByText("建立失敗，請再試一次");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("asks what kind of board, a free board unless this device chose another last time", async () => {
    spaceApi.create.mockResolvedValue({ ...space(), kind: "mindmap" });
    const onCreated = vi.fn();
    render(<NewSpaceDialog onClose={vi.fn()} onCreated={onCreated} />);
    expect(screen.getByRole("group", { name: "類型" })).toBeTruthy();
    expect((screen.getByRole("radio", { name: /自由白板/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /心智圖/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "讀書計畫" } });
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(spaceApi.create).toHaveBeenCalledWith("讀書計畫", "mindmap");
    cleanup();
    render(<NewSpaceDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    expect((screen.getByRole("radio", { name: /心智圖/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("offers every kind: a free board, a mind map and a loop diagram, and no flowchart nor class diagram", async () => {
    spaceApi.create.mockResolvedValue({ ...space(), kind: "loops" });
    render(<NewSpaceDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    const kinds = within(screen.getByRole("group", { name: "類型" })).getAllByRole("radio");
    expect(kinds.map((r) => (r.closest("label")?.textContent ?? "").match(/^(自由白板|心智圖|流程圖|類別圖|系統循環圖)/)?.[1]))
      .toEqual(["自由白板", "心智圖", "系統循環圖"]);
    fireEvent.click(screen.getByRole("radio", { name: /系統循環圖/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "模型" } });
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await waitFor(() => expect(spaceApi.create).toHaveBeenCalledWith("模型", "loops"));
  });

  it("makes a loop diagram", async () => {
    spaceApi.create.mockResolvedValue({ ...space(), kind: "loops" });
    render(<NewSpaceDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: /系統循環圖/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "成長" } });
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await waitFor(() => expect(spaceApi.create).toHaveBeenCalledWith("成長", "loops"));
  });

  it("closes on Escape, the cancel button, or a click outside", () => {
    const onClose = vi.fn();
    const { container } = render(<NewSpaceDialog onClose={onClose} onCreated={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    fireEvent.mouseDown(container.querySelector(".modal-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
