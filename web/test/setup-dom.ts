import { afterEach } from "vitest";
import { forgetKept } from "../src/ui/kept";

// each test opens the site afresh: no list kept from the one before
afterEach(forgetKept);
// jsdom has no modal dialogs: one shown is just open, and closing it says so
if (typeof HTMLDialogElement !== "undefined") {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}
