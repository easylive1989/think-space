import { describe, it, expect } from "vitest";
import { createPanelHost } from "../src/canvas/panel-host";

/** Excalidraw's left panel for the selected elements, as it renders it: rows in a .panelColumn */
const excalidraw = () => {
  const root = document.createElement("div");
  root.innerHTML = '<div class="App-menu__left"><div class="panelColumn"><div>筆畫</div><fieldset>圖層</fieldset></div></div>';
  return root;
};

describe("createPanelHost", () => {
  it("puts its node first in Excalidraw's panel, before Excalidraw's own rows", () => {
    const root = excalidraw();
    const panel = createPanelHost();
    expect(panel.attach(root)).toBe(true);
    const column = root.querySelector(".panelColumn")!;
    expect(column.firstChild).toBe(panel.host);
    expect(column.children).toHaveLength(3);
  });

  it("stays put while it is still there, and follows the panel when Excalidraw makes a new one", () => {
    const root = excalidraw();
    document.body.append(root);
    const panel = createPanelHost();
    panel.attach(root);
    panel.attach(root);
    expect(root.querySelectorAll(".panelColumn > *")).toHaveLength(3);
    // nothing selected: Excalidraw removes the panel, and the node goes with it
    root.querySelector(".App-menu__left")!.remove();
    expect(panel.host.isConnected).toBe(false);
    expect(panel.attach(root)).toBe(false);
    // selected again: a new panel
    root.append(excalidraw().firstChild!);
    expect(panel.attach(root)).toBe(true);
    expect(root.querySelector(".panelColumn")!.firstChild).toBe(panel.host);
    root.remove();
  });

  it("does nothing without Excalidraw", () => {
    expect(createPanelHost().attach(null)).toBe(false);
  });
});
