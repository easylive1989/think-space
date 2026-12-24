/**
 * The way to the Think Space clipper extension (extension/bridge.js) from the site's own pages: the inbox saves a
 * YouTube video as the clipper would, opened in the owner's browser, transcript and all, rather than the server
 * fetching it (YouTube gives a server only "YouTube"). The bridge marks the page <html data-think-clipper="<version>">
 * and answers window messages.
 */

/** what the extension needs to be, to open videos for the site */
export const CLIPPER_MIN = "0.3.0";

export class ClipperError extends Error {
  constructor(readonly code: "missing" | "timeout" | "failed") { super(code); }
}

/** a YouTube video (watch?v= or /shorts/), which the extension opens for the site; the same rule as extension/api.js */
export function isVideo(address: string): boolean {
  let u: URL;
  try { u = new URL(address); } catch { return false; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.hostname !== "youtube.com" && !u.hostname.endsWith(".youtube.com")) return false;
  return u.pathname === "/watch" ? !!u.searchParams.get("v") : u.pathname.startsWith("/shorts/") && !!u.pathname.split("/")[2];
}

/** the extension's version, when it is installed (and has its bridge on this site) */
export const clipperVersion = (): string | undefined => document.documentElement.dataset.thinkClipper || undefined;

/**
 * The video's page as the extension clipped it, in a tab it opens and closes again in the background. Takes a few
 * seconds, more while YouTube is slow to give the transcript.
 */
export function grabVideo(url: string, { timeoutMs = 90_000 } = {}): Promise<{ title: string; html: string }> {
  if (!clipperVersion()) return Promise.reject(new ClipperError("missing"));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const finish = () => { clearTimeout(timer); window.removeEventListener("message", listen); };
    const listen = (e: MessageEvent) => {
      // the bridge, in this very page (an embedded frame cannot pass for it)
      if (e.source !== window || e.origin !== location.origin) return;
      const answer = e.data as { from?: string; id?: string; page?: { title?: unknown; html?: unknown }; error?: string } | null;
      if (answer?.from !== "think-clipper" || answer.id !== id) return;
      finish();
      const page = answer.page;
      if (page && typeof page.html === "string" && page.html) resolve({ title: typeof page.title === "string" ? page.title : "", html: page.html });
      else reject(new ClipperError(answer.error === "unreachable" ? "missing" : "failed"));
    };
    const timer = setTimeout(() => { finish(); reject(new ClipperError("timeout")); }, timeoutMs);
    window.addEventListener("message", listen);
    window.postMessage({ to: "think-clipper", type: "grab", id, url }, location.origin);
  });
}
