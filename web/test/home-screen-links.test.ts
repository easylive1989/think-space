import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ leaveTo: vi.fn() }));
vi.mock("../src/ui/leave-site", () => ({ leaveTo: mocks.leaveTo }));
import { inHomeScreenApp, openInSafari, sendLinksOutOfHomeScreenApp } from "../src/ui/home-screen-links";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const nav = (standalone: boolean | undefined, userAgent: string, maxTouchPoints: number) => ({ standalone, userAgent, maxTouchPoints }) as unknown as Navigator;

function pretend(standalone: boolean) {
  Object.defineProperty(navigator, "standalone", { value: standalone, configurable: true });
  Object.defineProperty(navigator, "userAgent", { value: IPHONE, configurable: true });
}

let stop = () => {};
beforeEach(() => { mocks.leaveTo.mockClear(); pretend(true); });
afterEach(() => {
  stop();
  stop = () => {};
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "standalone");
  Reflect.deleteProperty(navigator, "userAgent");
});

/** clicks the link in `html`; whether the browser was left to follow it (jsdom itself goes nowhere) */
function click(html: string, init: MouseEventInit = {}) {
  document.body.innerHTML = html;
  const link = document.querySelector("a")!;
  let followed = true;
  const last = (e: Event) => { followed = !e.defaultPrevented; e.preventDefault(); };
  window.addEventListener("click", last, { once: true });
  (link.firstElementChild ?? link).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
  return { link, followed };
}
const sentTo = () => mocks.leaveTo.mock.calls.map((c) => c[0]);

describe("the site opened from an iPhone's home screen", () => {
  it("is told from a tab, another system and a Mac", () => {
    expect(inHomeScreenApp(nav(true, IPHONE, 5))).toBe(true);
    expect(inHomeScreenApp(nav(true, MAC, 5))).toBe(true); // an iPad
    expect(inHomeScreenApp(nav(false, IPHONE, 5))).toBe(false);
    expect(inHomeScreenApp(nav(undefined, IPHONE, 5))).toBe(false);
    expect(inHomeScreenApp(nav(true, MAC, 0))).toBe(false);
  });

  it("opens another site's link in Safari, whatever its target", () => {
    stop = sendLinksOutOfHomeScreenApp(document);
    expect(click('<a href="https://example.com/a?b=1#c"><b>x</b></a>').followed).toBe(false);
    expect(click('<a href="https://example.com/new" target="_blank">x</a>').followed).toBe(false);
    expect(sentTo()).toEqual(["x-safari-https://example.com/a?b=1#c", "x-safari-https://example.com/new"]);
  });

  it("opens an http link, and any on an iOS without Safari's scheme, in a window over the app", () => {
    stop = sendLinksOutOfHomeScreenApp(document);
    const http = click('<a href="http://example.com/">x</a>');
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { canParse: undefined }));
    const old = click('<a href="https://example.com/">x</a>');
    for (const { link, followed } of [http, old]) {
      expect(followed).toBe(true);
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
    }
    expect(sentTo()).toEqual([]);
  });

  it("leaves the site's own links, mail, downloads, modified clicks and clicks the page handled", () => {
    stop = sendLinksOutOfHomeScreenApp(document);
    for (const html of ['<a href="/read/a1">x</a>', '<a href="mailto:a@example.com">x</a>', '<a href="https://example.com/f" download>x</a>']) {
      const { link, followed } = click(html);
      expect(followed).toBe(true);
      expect(link.target).toBe("");
    }
    click('<a href="https://example.com/">x</a>', { metaKey: true });
    const handled = (e: Event) => e.preventDefault();
    document.body.addEventListener("click", handled);
    click('<a href="https://example.com/">x</a>');
    document.body.removeEventListener("click", handled);
    expect(sentTo()).toEqual([]);
  });

  it("changes nothing in an ordinary tab", () => {
    pretend(false);
    stop = sendLinksOutOfHomeScreenApp(document);
    const { link, followed } = click('<a href="https://example.com/">x</a>');
    expect(followed).toBe(true);
    expect(link.target).toBe("");
    expect(openInSafari("https://example.com/")).toBe(false);
    expect(sentTo()).toEqual([]);
  });
});
