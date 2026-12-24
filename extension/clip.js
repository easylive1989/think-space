// Runs in the tab being clipped (chrome.scripting.executeScript serializes the function), so it is self-contained:
// no imports, no outside names.

/**
 * The page as the browser has drawn it, for the server to pick the article out of (Defuddle, as Obsidian Web
 * Clipper does): the live DOM after scripts ran and a paywall opened, less what is hidden on screen (the server
 * has no styles to tell), images at the address they loaded from. selection: the HTML of what is selected, or null.
 * A YouTube video brings its transcript along (youtubeTranscript). href: the page's address (tests name another).
 */
export async function grabPage({ href = location.href } = {}) {
  // everything it uses is in here: executeScript sends the function alone into the tab
  const TRANSCRIPT_PANEL = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]';
  const NEW_SEGMENT = "transcript-segment-view-model";
  const live = document.documentElement;
  const copy = live.cloneNode(true);
  // cloneNode keeps document order, so the nth element of one is the nth of the other
  const liveEls = live.querySelectorAll("body *");
  const copyEls = copy.querySelectorAll("body *");
  const hidden = [];
  for (let i = 0; i < liveEls.length; i++) {
    const el = liveEls[i];
    const tag = el.tagName;
    if (tag === "IMG" && el.currentSrc) copyEls[i].setAttribute("src", el.currentSrc);
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "TEMPLATE") continue;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") hidden.push(copyEls[i]);
  }
  for (const el of hidden) el.remove();
  // structured data stays: it names the author and the date (Defuddle reads it, as in Obsidian Web Clipper)
  for (const el of copy.querySelectorAll('script:not([type="application/ld+json"]), style, noscript, template, link[rel=stylesheet]')) el.remove();

  let selection = null;
  const chosen = getSelection();
  if (chosen && !chosen.isCollapsed && chosen.toString().trim()) {
    const box = document.createElement("div");
    for (let i = 0; i < chosen.rangeCount; i++) box.append(chosen.getRangeAt(i).cloneContents());
    for (const el of box.querySelectorAll("script, style, noscript, template")) el.remove();
    selection = box.innerHTML;
  }
  // the transcript goes where YouTube draws it, as markup only: elements made here would be YouTube's own components
  for (const el of copy.querySelectorAll(TRANSCRIPT_PANEL)) el.remove();
  // YouTube's newer transcript panel (transcript-segment-view-model) sits in a panel with no target-id of its own
  for (const seg of copy.querySelectorAll(NEW_SEGMENT)) (seg.closest("ytd-engagement-panel-section-list-renderer") ?? seg).remove();
  // the channel, where Defuddle looks for it first: YouTube's own mark of it is hidden (so left out above), and
  // without it Defuddle names the author of a comment the page's structured data carries
  const channel = youtubeChannel(href);
  if (channel && copy.querySelector("body")) {
    const author = document.createElement("span");
    author.setAttribute("itemprop", "author");
    const name = document.createElement("meta");
    name.setAttribute("itemprop", "name");
    name.setAttribute("content", channel);
    author.append(name);
    copy.querySelector("body").prepend(author);
  }
  let html = copy.outerHTML;
  const transcript = await youtubeTranscript(href);
  if (transcript) {
    const at = html.lastIndexOf("</body>");
    html = `${html.slice(0, at)}${transcriptPanel(transcript)}${html.slice(at)}`;
  }
  return { url: href, title: document.title, html: `<!doctype html>${html}`, selection };

  /**
   * The video's transcript as [{ at: "1:05", text }], or null (not a video, no captions, YouTube said no). Found the
   * way Obsidian Web Clipper finds it (Defuddle's YouTube extractor, run in the browser): the panel when it is open,
   * else the captions the page names, else those YouTube's player API names, else by opening the panel. Asked of
   * youtube.com from the tab itself, with the person's own session; the server fetches nothing.
   */
  async function youtubeTranscript(address) {
    const videoId = youtubeVideo(address);
    if (!videoId) return null;
    const shown = panelSegments();
    if (shown) return shown;
    const inline = pickTrack(inlinePlayer(videoId));
    const fromPage = inline && await captions(inline);
    if (fromPage) return fromPage;
    const fromApi = pickTrack(await player(videoId));
    const asked = fromApi && fromApi.baseUrl !== inline?.baseUrl && await captions(fromApi);
    return asked || await openPanel();
  }

  /** the YouTube video's id at the address, or null */
  function youtubeVideo(address) {
    let url;
    try { url = new URL(address); } catch { return null; }
    if (url.hostname !== "youtube.com" && !url.hostname.endsWith(".youtube.com")) return null;
    return (url.pathname === "/watch" ? url.searchParams.get("v")
      : url.pathname.startsWith("/shorts/") ? url.pathname.split("/")[2] : null) || null;
  }

  /** the channel that posted the video, as the page names it, or null */
  function youtubeChannel(address) {
    const videoId = youtubeVideo(address);
    const author = videoId && inlinePlayer(videoId)?.videoDetails?.author;
    return typeof author === "string" && author.trim() ? author.trim() : null;
  }

  /**
   * the transcript panel's lines, when it is open: YouTube's older panel (ytd-transcript-segment-renderer) or its
   * newer one (transcript-segment-view-model, 2026-12: timestamp, a spoken label of it, then the words)
   */
  function panelSegments() {
    const box = document.querySelector(`${TRANSCRIPT_PANEL} #segments-container`);
    const older = [...(box?.querySelectorAll("ytd-transcript-segment-renderer") ?? [])].map((seg) => ({
      at: seg.querySelector(".segment-timestamp")?.textContent ?? "",
      text: seg.querySelector(".segment-text")?.textContent ?? "",
    }));
    const newer = [...document.querySelectorAll(NEW_SEGMENT)].map((seg) => ({
      at: seg.querySelector(".ytwTranscriptSegmentViewModelTimestamp")?.textContent ?? "",
      text: seg.querySelector(".ytAttributedStringHost")?.textContent ?? "",
    }));
    const segments = (older.length ? older : newer)
      .map((s) => ({ at: s.at.trim(), text: s.text.replace(/\s+/g, " ").trim() }))
      .filter((s) => /^\d+(:\d+){1,2}$/.test(s.at) && s.text);
    return segments.length ? segments : null;
  }

  async function openPanel() {
    const button = document.querySelector("ytd-video-description-transcript-section-renderer button");
    if (!button) return null;
    button.click();
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const segments = panelSegments();
      if (segments) return segments;
    }
    return null;
  }

  /** ytInitialPlayerResponse as the page holds it, unless it is the video watched before (YouTube navigates in place) */
  function inlinePlayer(videoId) {
    for (const script of document.querySelectorAll("script:not([src])")) {
      const text = script.textContent ?? "";
      const name = text.indexOf("ytInitialPlayerResponse");
      if (name < 0) continue;
      const data = jsonAt(text, text.indexOf("{", name));
      if (data?.videoDetails?.videoId === videoId) return data;
    }
    return null;
  }

  /** the JSON object starting at `start`, read up to its closing brace (braces in strings do not count) */
  function jsonAt(text, start) {
    if (start < 0) return null;
    let depth = 0;
    let quoted = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === "\\") i++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
      }
    }
    return null;
  }

  /** the player data YouTube's API gives for the video (the clients that need no special User-Agent) */
  async function player(videoId) {
    for (const client of [{ clientName: "IOS", clientVersion: "20.10.3" }, { clientName: "WEB", clientVersion: "2.20240101.00.00" }]) {
      try {
        const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
          method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(4000),
          body: JSON.stringify({ context: { client }, videoId }),
        });
        const data = res.ok ? await res.json() : null;
        if (tracksOf(data).length) return data;
      } catch { /* the next client */ }
    }
    return null;
  }

  function tracksOf(data) {
    const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    return Array.isArray(tracks) ? tracks.filter((t) => t?.baseUrl) : [];
  }

  /**
   * The captions in the language spoken: a person's own in that language, else YouTube's automatic ones. What was
   * spoken is the language of the video's original audio track, else that of its automatic captions when there is
   * one such language. A video YouTube dubs has automatic captions for every dub (hnxn16HtLIk: twenty, Bengali or
   * Japanese first), so the first automatic track says nothing. Then the captions YouTube names for the original
   * audio (its defaultCaptionTrackIndex, or the first of its captionTrackIndices: the player API names only those),
   * else English, else the first.
   */
  function pickTrack(data) {
    const tracks = tracksOf(data);
    if (!tracks.length) return null;
    const base = (code) => String(code ?? "").toLowerCase().split(/[-_.]/)[0];
    const automatic = [...new Set(tracks.filter((t) => t.kind === "asr").map((t) => base(t.languageCode)))];
    const spoken = base(originalAudio(data)) || (automatic.length === 1 ? automatic[0] : "");
    if (spoken) {
      const inSpoken = tracks.filter((t) => base(t.languageCode) === spoken);
      const chosen = inSpoken.find((t) => t.kind !== "asr") ?? inSpoken[0];
      if (chosen) return chosen;
    }
    const list = data.captions.playerCaptionsTracklistRenderer;
    const audio = Array.isArray(list.audioTracks) ? list.audioTracks[list.defaultAudioTrackIndex ?? 0] ?? list.audioTracks[0] : undefined;
    const named = audio?.captionTrackIndices;
    const index = audio?.defaultCaptionTrackIndex ?? list.defaultCaptionTrackIndex ?? (Array.isArray(named) ? named[0] : undefined);
    if (typeof index === "number" && tracks[index]) return tracks[index];
    const written = tracks.filter((t) => t.kind !== "asr");
    const pool = written.length ? written : tracks;
    return pool.find((t) => base(t.languageCode) === "en") ?? pool[0];
  }

  /** the language of the video's original audio ("en-US.4" is en-US), when YouTube dubs it into others */
  function originalAudio(data) {
    const formats = data?.streamingData?.adaptiveFormats;
    const original = Array.isArray(formats) ? formats.find((f) => f?.audioTrack?.audioIsDefault) : undefined;
    return typeof original?.audioTrack?.id === "string" ? original.audioTrack.id : undefined;
  }

  /** a caption track's lines (YouTube's srv3 <p t> or plain <text start>), or null */
  async function captions(track) {
    try {
      const url = new URL(track.baseUrl);
      if (url.hostname !== "youtube.com" && !url.hostname.endsWith(".youtube.com")) return null;
      const res = await fetch(url.href, { signal: AbortSignal.timeout(4000) });
      const xml = res.ok ? await res.text() : "";
      if (!xml.trim()) return null;
      const doc = new DOMParser().parseFromString(xml, "text/xml");
      const lines = [];
      for (const p of doc.querySelectorAll("p[t]")) {
        const words = [...p.querySelectorAll("s")].map((w) => w.textContent).join("");
        lines.push({ seconds: Number(p.getAttribute("t")) / 1000, text: words || p.textContent });
      }
      if (!lines.length) {
        for (const t of doc.querySelectorAll("text[start]")) lines.push({ seconds: Number(t.getAttribute("start")), text: t.textContent });
      }
      const segments = lines.map((l) => ({ at: clock(l.seconds), text: (l.text ?? "").replace(/\s+/g, " ").trim() }))
        .filter((s) => s.at && s.text);
      return segments.length ? segments : null;
    } catch {
      return null;
    }
  }

  /** seconds as YouTube's panel writes them: 1:05, 1:02:03 */
  function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "";
    const s = Math.floor(seconds);
    const two = (n) => String(n).padStart(2, "0");
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
  }

  /** the panel YouTube draws, which Defuddle reads on the server as it does in Obsidian Web Clipper */
  function transcriptPanel(segments) {
    const escape = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rows = segments.map((s) => `<ytd-transcript-segment-renderer><div class="segment-timestamp">${escape(s.at)}</div>`
      + `<div class="segment-text">${escape(s.text)}</div></ytd-transcript-segment-renderer>`).join("");
    return `<ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript"><div id="segments-container">${rows}</div></ytd-engagement-panel-section-list-renderer>`;
  }
}
