import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
// @ts-expect-error plain JavaScript, no types
import { grabPage } from "../../extension/clip.js";

const VIDEO = "https://www.youtube.com/watch?v=vid12345678";
const INLINE = "https://www.youtube.com/api/timedtext?v=vid12345678&lang=en&kind=asr";
const FROM_API = "https://www.youtube.com/api/timedtext?v=vid12345678&lang=zh-TW";
const playerResponse = (videoId: string, baseUrl: string) => JSON.stringify({
  videoDetails: { videoId },
  captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl, languageCode: "en", kind: "asr" }] } },
});

type Answer = string | { json: unknown } | Error;
let answers: Record<string, Answer>;
let asked: { url: string; method: string }[];

beforeEach(() => {
  document.head.innerHTML = "<title>好影片 - YouTube</title>";
  document.body.innerHTML = `<h1>好影片</h1><div id="description">影片說明</div>
    <script>var ytInitialPlayerResponse = ${playerResponse("vid12345678", INLINE)};var meta = {};</script>`;
  answers = {};
  asked = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    asked.push({ url, method: init.method ?? "GET" });
    const a = answers[url];
    if (a === undefined || a instanceof Error) throw a ?? new TypeError("offline");
    return typeof a === "string" ? new Response(a) : new Response(JSON.stringify(a.json));
  }));
});
afterEach(() => vi.unstubAllGlobals());

/** the transcript as it went to the server: YouTube's own transcript panel, which Defuddle reads (clip.ts) */
function transcriptOf(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const panel = doc.querySelector('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"] #segments-container');
  return panel && [...panel.querySelectorAll("ytd-transcript-segment-renderer")].map((s) =>
    `${s.querySelector(".segment-timestamp")!.textContent} ${s.querySelector(".segment-text")!.textContent}`);
}

describe("grabPage on a YouTube video", () => {
  it("brings the transcript along, from the captions the page names, as Obsidian Web Clipper does", async () => {
    answers[INLINE] = `<?xml version="1.0"?><timedtext format="3"><body><p t="1000" d="2000"><s>hello</s><s> world</s></p>
      <p t="65500" d="1000">second &amp; &lt;line&gt;</p><p t="3723000" d="1000">last</p></body></timedtext>`;
    const page = await grabPage({ href: VIDEO });
    expect(transcriptOf(page.html)).toEqual(["0:01 hello world", "1:05 second & <line>", "1:02:03 last"]);
    expect(page.html).not.toContain("<line>");
    expect(page.html).toContain("影片說明");
    expect(asked).toEqual([{ url: INLINE, method: "GET" }]);
  });

  it("asks YouTube for the captions when the page's own are out of date or say nothing", async () => {
    answers[INLINE] = "";
    answers["https://www.youtube.com/youtubei/v1/player?prettyPrint=false"] = { json: JSON.parse(playerResponse("vid12345678", FROM_API)) };
    answers[FROM_API] = `<transcript><text start="2.5" dur="1">從 API 來的</text></transcript>`;
    const page = await grabPage({ href: VIDEO });
    expect(transcriptOf(page.html)).toEqual(["0:02 從 API 來的"]);
  });

  it("takes the captions in the language spoken, not a dubbed audio track's translation", async () => {
    // a video YouTube dubs into other languages: the first audio track (a dub) names Bengali captions as its default
    const track = (lang: string, kind?: string) => ({ baseUrl: `https://www.youtube.com/api/timedtext?v=vid12345678&lang=${lang}${kind ? `&kind=${kind}` : ""}`, languageCode: lang, ...(kind ? { kind } : {}) });
    const tracks = [track("ar"), track("bn"), track("en"), track("en", "asr")];
    const player = (captionTracks: object[], extra: object = {}) => JSON.stringify({ videoDetails: { videoId: "vid12345678" }, ...extra,
      captions: { playerCaptionsTracklistRenderer: { captionTracks, audioTracks: [{ defaultCaptionTrackIndex: 1 }, { defaultCaptionTrackIndex: 2 }] } } });
    for (const t of tracks) answers[t.baseUrl] = `<transcript><text start="1">${t.languageCode}${t.kind ?? ""}</text></transcript>`;

    document.body.innerHTML = `<script>var ytInitialPlayerResponse = ${player(tracks)};</script>`;
    expect(transcriptOf((await grabPage({ href: VIDEO })).html)).toEqual(["0:01 en"]);
    // without YouTube's own captions, the language of the video's original audio says what was spoken
    const original = { streamingData: { adaptiveFormats: [
      { mimeType: "audio/mp4", audioTrack: { id: "bn.3", audioIsDefault: false } },
      { mimeType: "audio/mp4", audioTrack: { id: "en-US.4", audioIsDefault: true } }] } };
    document.body.innerHTML = `<script>var ytInitialPlayerResponse = ${player(tracks.slice(0, 3), original)};</script>`;
    expect(transcriptOf((await grabPage({ href: VIDEO })).html)).toEqual(["0:01 en"]);
    // nothing tells what was spoken: YouTube's default, as before
    document.body.innerHTML = `<script>var ytInitialPlayerResponse = ${player(tracks.slice(0, 3))};</script>`;
    expect(transcriptOf((await grabPage({ href: VIDEO })).html)).toEqual(["0:01 bn"]);
  });

  it("takes English on a dubbed video whose captions are all automatic, as YouTube's player API lists them", async () => {
    // hnxn16HtLIk as YouTube's IOS client gave it: twenty automatic tracks, one per dub, Bengali first; the audio
    // tracks name no default captions, only captionTrackIndices with the original's language first
    const langs = ["bn", "nl", "en", "fr", "de"];
    const tracks = langs.map((lang) => ({ baseUrl: `https://www.youtube.com/api/timedtext?v=vid12345678&lang=${lang}&kind=asr`, languageCode: lang, kind: "asr" }));
    for (const t of tracks) answers[t.baseUrl] = `<transcript><text start="1">${t.languageCode}</text></transcript>`;
    const ios = (extra: object) => JSON.stringify({ videoDetails: { videoId: "vid12345678" }, ...extra, captions: { playerCaptionsTracklistRenderer: {
      captionTracks: tracks, defaultAudioTrackIndex: 1, audioTracks: [{ captionTrackIndices: [2, 0, 1, 3, 4] }, { captionTrackIndices: [2, 0, 1, 3, 4] }] } } });
    const formats = { streamingData: { adaptiveFormats: [
      { audioTrack: { id: "bn.10", audioIsDefault: false, isAutoDubbed: true } }, { audioTrack: { id: "en-US.4", audioIsDefault: true } }] } };
    for (const page of [ios(formats), ios({})]) {
      document.body.innerHTML = `<script>var ytInitialPlayerResponse = ${page};</script>`;
      expect(transcriptOf((await grabPage({ href: VIDEO })).html)).toEqual(["0:01 en"]);
    }
    // as the watch page lists them: Japanese first, the original audio track names English as its default
    const web = JSON.stringify({ videoDetails: { videoId: "vid12345678" }, captions: { playerCaptionsTracklistRenderer: {
      captionTracks: [tracks[4], tracks[0], tracks[2]], defaultAudioTrackIndex: 0,
      audioTracks: [{ captionTrackIndices: [2, 0, 1], defaultCaptionTrackIndex: 2 }] } } });
    document.body.innerHTML = `<script>var ytInitialPlayerResponse = ${web};</script>`;
    expect(transcriptOf((await grabPage({ href: VIDEO })).html)).toEqual(["0:01 en"]);
  });

  it("names the channel where Defuddle looks first, not the author of a comment in the page's structured data", async () => {
    document.body.innerHTML = `<script type="application/ld+json">{"@type":"VideoObject","comment":[{"author":{"name":"@IndieanApes"}}]}</script>
      <script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"vid12345678","author":"Starter Story"}};</script>`;
    const doc = new DOMParser().parseFromString((await grabPage({ href: VIDEO })).html, "text/html");
    expect(doc.querySelector('[itemprop="author"] [itemprop="name"]')?.getAttribute("content")).toBe("Starter Story");
    // another video's page data names nobody
    document.body.innerHTML = `<script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"otherVideo1","author":"別人"}};</script>`;
    expect((await grabPage({ href: VIDEO })).html).not.toContain('itemprop="author"');
  });

  it("never takes the captions of the video watched before (YouTube keeps the old page data)", async () => {
    document.body.innerHTML = `<script>var ytInitialPlayerResponse = ${playerResponse("otherVideo1", INLINE)};</script>`;
    answers[INLINE] = `<transcript><text start="1">別支影片</text></transcript>`;
    const page = await grabPage({ href: VIDEO });
    expect(transcriptOf(page.html)).toBeNull();
    expect(asked.map((a) => a.url)).not.toContain(INLINE);
  });

  it("opens YouTube's transcript panel when the captions cannot be fetched", async () => {
    document.body.insertAdjacentHTML("beforeend",
      `<ytd-video-description-transcript-section-renderer><button>顯示轉錄稿</button></ytd-video-description-transcript-section-renderer>`);
    document.querySelector("button")!.addEventListener("click", () => setTimeout(() => document.body.insertAdjacentHTML("beforeend",
      `<ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript"><div id="segments-container">
        <ytd-transcript-segment-renderer><div class="segment-timestamp"> 0:07 </div><div class="segment-text"> 面板裡的字 </div></ytd-transcript-segment-renderer>
      </div></ytd-engagement-panel-section-list-renderer>`), 50));
    const page = await grabPage({ href: VIDEO });
    expect(transcriptOf(page.html)).toEqual(["0:07 面板裡的字"]);
  });

  it("reads YouTube's newer transcript panel (transcript-segment-view-model) when the caption files come back empty", async () => {
    // since late 2026 the caption files need a token the page alone cannot give: YouTube answers 200 with nothing
    answers[INLINE] = "";
    document.body.insertAdjacentHTML("beforeend",
      `<ytd-video-description-transcript-section-renderer><button>顯示轉錄稿</button></ytd-video-description-transcript-section-renderer>`);
    document.querySelector("button")!.addEventListener("click", () => setTimeout(() => document.body.insertAdjacentHTML("beforeend",
      `<ytd-engagement-panel-section-list-renderer visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"><div class="ytwTimelineItemViewModelContentItems">
        <timeline-chapter-view-model><h3 class="ytwTimelineChapterViewModelTitle">第 1 章節：Introduction</h3></timeline-chapter-view-model>
        <transcript-segment-view-model><div class="ytwTranscriptSegmentViewModelTimestamp"> 0:13 </div><div class="ytwTranscriptSegmentViewModelTimestampA11yLabel">13 秒</div><span class="ytAttributedStringHost"> Uh thank   you everybody. </span></transcript-segment-view-model>
        <transcript-segment-view-model><div class="ytwTranscriptSegmentViewModelTimestamp">1:02:03</div><div class="ytwTranscriptSegmentViewModelTimestampA11yLabel">1 小時 2 分鐘 3 秒</div><span class="ytAttributedStringHost">最後一段</span></transcript-segment-view-model>
      </div></ytd-engagement-panel-section-list-renderer>`), 50));
    const page = await grabPage({ href: VIDEO });
    expect(transcriptOf(page.html)).toEqual(["0:13 Uh thank you everybody.", "1:02:03 最後一段"]);
  });

  it("leaves an open newer transcript panel out of the page, sending it once as the panel Defuddle reads", async () => {
    document.body.insertAdjacentHTML("beforeend",
      `<ytd-engagement-panel-section-list-renderer visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"><div>
        <transcript-segment-view-model><div class="ytwTranscriptSegmentViewModelTimestamp">0:05</div><div class="ytwTranscriptSegmentViewModelTimestampA11yLabel">5 秒</div><span class="ytAttributedStringHost">已經打開的面板</span></transcript-segment-view-model>
      </div></ytd-engagement-panel-section-list-renderer>`);
    const page = await grabPage({ href: VIDEO });
    expect(transcriptOf(page.html)).toEqual(["0:05 已經打開的面板"]);
    expect(page.html.split("已經打開的面板")).toHaveLength(2);
    expect(page.html).not.toContain("transcript-segment-view-model");
  });

  it("sends the page without a transcript when there is none to be had", async () => {
    const page = await grabPage({ href: VIDEO });
    expect(transcriptOf(page.html)).toBeNull();
    expect(page.html).toContain("影片說明");
  });

  it("leaves other pages alone", async () => {
    const page = await grabPage({ href: "https://example.com/watch?v=vid12345678" });
    expect(asked).toEqual([]);
    expect(transcriptOf(page.html)).toBeNull();
  });
});
