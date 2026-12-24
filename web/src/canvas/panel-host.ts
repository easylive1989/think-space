/**
 * A node of our own kept first in Excalidraw's left panel for the selected elements (it has no official way to add
 * to it), for the card settings to be portalled into. Excalidraw drops the panel when nothing is selected and makes a
 * new one later, so attach is called again after each change; it only searches when the node has gone. React leaves
 * the node alone in between: it moves and removes only the panel's rows it made.
 */
export function createPanelHost() {
  const host = document.createElement("div");
  host.className = "ts-card-panel";
  return {
    host,
    /** puts the node in the panel shown under `root`; false when there is none (nothing selected, or a phone) */
    attach(root: HTMLElement | null): boolean {
      const panel = host.isConnected ? host.parentElement : root?.querySelector(".App-menu__left .panelColumn");
      if (!panel) return false;
      if (panel.firstChild !== host) panel.prepend(host);
      return true;
    },
  };
}
