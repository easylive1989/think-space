import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { LicensesPage } from "../src/pages/LicensesPage";
import { FONT_LICENSES } from "../src/pages/font-licenses";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("LicensesPage", () => {
  it("lists the packages with their license text and the canvas's fonts, asking the server nothing", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    render(<Router hook={memoryLocation({ path: "/licenses" }).hook}><LicensesPage /></Router>);
    expect(screen.getByRole("heading", { level: 1, name: "開放原始碼授權" })).toBeTruthy();
    const excalidraw = screen.getByText("@excalidraw/excalidraw").closest("details")!;
    expect(excalidraw.textContent).toContain("0.18.1");
    expect(excalidraw.textContent).toContain("MIT");
    expect(excalidraw.textContent).toContain("Copyright (c) 2020 Excalidraw");
    expect(screen.getByRole("heading", { name: "字型" })).toBeTruthy();
    expect(FONT_LICENSES.map((f) => f.name)).toEqual(
      ["Excalifont", "Virgil", "Xiaolai", "Nunito", "Lilita One", "Comic Shanns", "Cascadia Code", "Liberation Sans", "Assistant"]);
    const fonts = screen.getByRole("list", { name: "字型" });
    for (const font of FONT_LICENSES) expect(fonts.textContent).toContain(`${font.name}：${font.license}`);
    expect(fetch).not.toHaveBeenCalled();
  });
});
