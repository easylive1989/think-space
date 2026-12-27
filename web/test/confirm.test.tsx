import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ConfirmHost, confirmFirst } from "../src/ui/confirm";
import { inTwo } from "../src/ui/confirm-words";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("a question before what cannot be taken back", () => {
  it("has the question as its title and the rest under it, past a question in a name", () => {
    expect(inTwo("刪除「甲」？它會移到垃圾桶。", "刪除")).toEqual({ title: "刪除「甲」？", body: "它會移到垃圾桶。" });
    expect(inTwo("刪除「為什麼？」？它會移到垃圾桶。", "刪除")).toEqual({ title: "刪除「為什麼？」？", body: "它會移到垃圾桶。" });
    expect(inTwo("刪除資料夾？", "刪除")).toEqual({ title: "刪除資料夾？" });
    const long = "會登出每一台登入過的裝置（包括這一台），確定嗎？之前的一句也算在這裡面";
    expect(inTwo("會登出每一台登入過的裝置（包括正在用的這一台），確定嗎？", "登出所有裝置")).toEqual({ title: "登出所有裝置", body: "會登出每一台登入過的裝置（包括正在用的這一台），確定嗎？" });
    expect(inTwo(long, "登出").body).toBe("之前的一句也算在這裡面");
  });

  it("starts on 取消, and says what was pressed; its keys stay its own", async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event("close")); };
    render(<ConfirmHost />);
    let first!: Promise<boolean>;
    act(() => { first = confirmFirst("刪除「甲」？它會移到垃圾桶。", "刪除"); });
    const under = vi.fn();
    document.addEventListener("keydown", under);
    fireEvent.keyDown(screen.getByRole("button", { name: "取消" }), { key: "Delete" });
    document.removeEventListener("keydown", under);
    expect(under).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    await expect(first).resolves.toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    // another question is a no to the one before
    let second!: Promise<boolean>, third!: Promise<boolean>;
    act(() => { second = confirmFirst("刪除「乙」？", "刪除"); });
    act(() => { third = confirmFirst("刪除「丙」？", "刪除"); });
    await expect(second).resolves.toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await expect(third).resolves.toBe(false);
  });

  it("asks with the browser's own where the site draws none", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await expect(confirmFirst("刪除？", "刪除")).resolves.toBe(true);
  });
});
