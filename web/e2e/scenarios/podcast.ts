import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { equal, eventually, visible } from "../assert";
import type { Harness } from "../harness";
import { keepAiKeys } from "../fixtures";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_GROQ_KEY } from "../fake-groq";
import { FAKE_OPENAI_KEY, FAKE_OPENAI_NO_QUOTA_KEY } from "../fake-openai";

const SHOTS = process.env.E2E_SHOTS;

/** seconds of silence as a WAV file: something any browser plays, and seeks in */
function silence(seconds: number): Buffer {
  const rate = 8000;
  const data = Buffer.alloc(rate * seconds, 128);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVE", 8);
  head.write("fmt ", 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34);
  head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** a podcast subscribed to from the inbox: an episode saved with its audio and the transcript its feed links to */
export async function run(h: Harness) {
  const audio = silence(40);
  const referers = new Map<string, string | undefined>();
  const site = createServer((req, res) => {
    referers.set(req.url ?? "", req.headers.referer);
    // as RSS.com's CDN does: a browser that says nowhere it came from is refused (ep48 is only fetched by the server)
    if ((req.url === "/ep47.wav" || req.url === "/after-leaving.wav") && !req.headers.referer) {
      res.writeHead(403);
      return res.end();
    }
    const at = (path: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`;
    if (req.url === "/rss") {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
        xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>工程室</title><link>${at("/")}</link>
        <item><title>第 47 集：軟體工程的未來</title><link>${at("/ep/47")}</link><guid isPermaLink="false">ep-47</guid>
          <description><![CDATA[<p>這集請到 <b>Andrey</b> 聊軟體工程。</p>]]></description>
          <enclosure url="${at("/ep47.wav")}" length="${audio.length}" type="audio/wav"/>
          <itunes:duration>4385</itunes:duration>
          <podcast:transcript url="${at("/ep47.vtt")}" type="text/vtt"/>
        </item>
        <item><title>第 48 集：沒有逐字稿</title><link>${at("/ep/48")}</link><guid isPermaLink="false">ep-48</guid>
          <description><![CDATA[<p>A chat with Andrey.</p>]]></description>
          <enclosure url="${at("/ep48.wav")}" length="${audio.length}" type="audio/wav"/>
        </item>
        <item><title>第 49 集：用 OpenAI 轉</title><link>${at("/ep/49")}</link><guid isPermaLink="false">ep-49</guid>
          <description><![CDATA[<p>Another chat.</p>]]></description>
          <enclosure url="${at("/ep49.wav")}" length="${audio.length}" type="audio/wav"/>
        </item></channel></rss>`);
    }
    if (req.url === "/ep47.vtt") {
      res.writeHead(200, { "content-type": "text/vtt; charset=utf-8" });
      return res.end("WEBVTT\n\n00:00.000 --> 00:05.000\n<v Dave>歡迎收聽。\n\n00:12.000 --> 00:20.000\n<v Andrey>謝謝邀請。\n\n00:30.000 --> 00:35.000\n<v Dave>最後一段。\n");
    }
    if (req.url === "/ep47.wav" || req.url === "/ep48.wav" || req.url === "/ep49.wav") {
      // as podcast hosts do: in ranges, so a player can seek
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
      if (!range) {
        res.writeHead(200, { "content-type": "audio/wav", "content-length": String(audio.length), "accept-ranges": "bytes" });
        return res.end(audio);
      }
      const from = Number(range[1]);
      const to = range[2] ? Math.min(Number(range[2]), audio.length - 1) : audio.length - 1;
      res.writeHead(206, { "content-type": "audio/wav", "content-length": String(to - from + 1), "accept-ranges": "bytes",
        "content-range": `bytes ${from}-${to}/${audio.length}` });
      return res.end(audio.subarray(from, to + 1));
    }
    res.writeHead(404);
    res.end();
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const feedUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/rss`;
  try {
    equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: feedUrl }) })).status, 201, "subscribed");
    const owner = await h.newPage({ loggedIn: true });
    await owner.goto(`${h.baseUrl}/inbox`);
    const entry = owner.locator(".inbox-item", { hasText: "第 47 集" });
    await visible(entry.locator(".inbox-meta", { hasText: "🎧 73 分鐘" }));
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/podcast-inbox.png` });
    // read in the inbox: it plays there, before it is ever put in 文件
    await entry.getByRole("button", { name: "閱讀" }).click();
    await visible(entry.getByRole("button", { name: "已抓全文" }));
    await entry.getByRole("button", { name: "閱讀" }).click();
    await owner.waitForURL(/\/inbox\/read\//);

    const read = owner.locator(".article-read");
    await visible(read.getByRole("heading", { name: "第 47 集：軟體工程的未來", level: 1 }));
    await visible(read.getByText("聊軟體工程", { exact: false }));
    const player = read.locator(".article-audio audio");
    await visible(player);
    equal(await player.getAttribute("src"), feedUrl.replace("/rss", "/ep47.wav"), "plays from where the podcast keeps it");
    equal(await read.locator(".transcript-time").count(), 3, "the transcript's times can be clicked");
    await visible(read.locator(".article-body p", { hasText: "Andrey：謝謝邀請。" }));

    // a line's time plays from there, and the line being spoken is marked
    await read.locator(".transcript-time", { hasText: "0:12" }).click();
    await eventually(async () => Math.floor(await player.evaluate((a: HTMLAudioElement) => a.currentTime)) >= 12, true, "went to 0:12");
    await eventually(async () => player.evaluate((a: HTMLAudioElement) => a.readyState >= HTMLMediaElement.HAVE_METADATA), true, "the audio loaded");
    await visible(read.locator("p.transcript-now", { hasText: "謝謝邀請" }));
    await read.getByRole("button", { name: "播放速度 1.5×" }).click();
    equal(await player.evaluate((a: HTMLAudioElement) => a.playbackRate), 1.5, "plays faster");
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/podcast-article.png` });

    // where it was stopped is kept on the server: opened again (on any device), it plays on from there
    await player.evaluate((a: HTMLAudioElement) => a.pause());
    const articleId = new URL(owner.url()).pathname.split("/").pop()!;
    const playedTo = async () => ((await (await h.api(`/api/inbox/${articleId}`)).json()) as { playedTo?: number }).playedTo ?? 0;
    await eventually(async () => (await playedTo()) >= 12, true, "where it was paused is saved");
    const stopped = await playedTo();
    await owner.reload();
    await visible(read.locator(".article-media-resume", { hasText: `上次播到 0:${String(Math.floor(stopped)).padStart(2, "0")}` }));
    await player.evaluate((a: HTMLAudioElement) => a.play());
    await eventually(async () => (await player.evaluate((a: HTMLAudioElement) => a.currentTime)) >= stopped - 0.5, true, "played on from where it was left");
    equal(await read.locator(".article-media-resume").count(), 0, "the note goes once it plays");
    await player.evaluate((a: HTMLAudioElement) => a.pause());
    // or from the start
    await owner.reload();
    await read.locator(".article-media-resume").getByRole("button", { name: "從頭播" }).click();
    await eventually(async () => !(await player.evaluate((a: HTMLAudioElement) => a.paused)), true, "plays");
    equal(await player.evaluate((a: HTMLAudioElement) => a.currentTime) < 5, true, "from the start");
    await player.evaluate((a: HTMLAudioElement) => a.pause());
    await eventually(playedTo, 0, "starting over is saved too");

    const saved = (await (await h.api(`/api/inbox/${articleId}`)).json()) as { audioUrl?: string };
    equal(saved?.audioUrl, feedUrl.replace("/rss", "/ep47.wav"), "the article keeps the audio's address");
    equal(referers.get("/ep47.wav"), `${new URL(h.baseUrl).origin}/`, "the audio host is told the site, not which article");
    // (the button is beside the article, not in it: looked for on the whole page)
    equal(await owner.getByRole("button", { name: "產生逐字稿" }).count(), 0, "an episode with a transcript has no 產生逐字稿");

    // leaving the article (no page load in between): the site says nothing about itself off its own pages again
    await owner.goBack();
    await visible(owner.locator(".inbox-item").first());
    // an episode is translated once its transcript is in: this one's came from its feed, so its card offers 翻譯
    await visible(entry.getByRole("button", { name: "翻譯", exact: true }));
    const after = feedUrl.replace("/rss", "/after-leaving.wav");
    await owner.evaluate((src) => { new Audio(src).load(); }, after);
    await eventually(async () => referers.has("/after-leaving.wav"), true, "the browser asked for the audio");
    equal(referers.get("/after-leaving.wav"), undefined, "no Referer once the article is left");

    // an episode whose feed has no transcript: made from its audio with the owner's Groq key, tidied by Claude
    await transcribed(h, owner, audio.length);
    // another, with OpenAI's Whisper chosen: sent with the AI section's OpenAI key, never to Groq
    await transcribedByOpenAi(h, owner, audio.length);
    await owner.context().close();
  } finally {
    await new Promise((r) => site.close(r));
  }
}

async function transcribed(h: Harness, owner: Awaited<ReturnType<Harness["newPage"]>>, bytes: number) {
  await owner.goto(`${h.baseUrl}/inbox`);
  const entry = owner.locator(".inbox-item", { hasText: "第 48 集" });
  // no transcript yet: its card has no 翻譯 (the transcript is made where it is read, then both are translated together)
  await visible(entry.getByRole("button", { name: "閱讀" }));
  equal(await entry.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "an episode without its transcript is not translated from its card");
  // its transcript is made while it is still in the inbox
  await entry.getByRole("button", { name: "閱讀" }).click();
  await visible(entry.getByRole("button", { name: "已抓全文" }));
  await entry.getByRole("button", { name: "閱讀" }).click();
  await owner.waitForURL(/\/inbox\/read\//);
  const read = owner.locator(".article-read");
  await visible(read.getByRole("heading", { name: "第 48 集：沒有逐字稿", level: 1 }));
  const articleUrl = owner.url();
  const articleId = new URL(articleUrl).pathname.split("/").pop()!;
  // nor where it is read: 產生逐字稿, in the bar where 翻譯 will be, says why as it is pointed at
  const bar = owner.locator(".inbox-article-actions.top");
  const make = bar.getByRole("button", { name: "產生逐字稿" });
  await visible(make);
  equal((await make.getAttribute("title"))?.includes("有逐字稿之後才能翻譯"), true, "產生逐字稿 says why there is no 翻譯");
  equal(await owner.getByText("有逐字稿之後才能翻譯", { exact: false }).count(), 0, "no line about it over the article");
  equal(await bar.getByRole("button").allInnerTexts(), ["AI 簡介", "產生逐字稿", "略過", "放到文件 ▾"], "the bar's buttons, in order");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/podcast-transcribe-bar.png` });
  await onAPhone(h, articleUrl);
  equal(await owner.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "no 翻譯 before the transcript");
  await owner.goto(`${h.baseUrl}/inbox`);
  await visible(entry.getByRole("button", { name: "已抓全文" }));
  equal(await entry.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "its card, read: still none");
  await owner.goto(articleUrl);

  // no Groq key in this browser yet: the reader says where to set one
  await owner.getByRole("button", { name: "產生逐字稿" }).click();
  await visible(owner.getByRole("alert").getByText("這台裝置還沒設 key", { exact: false }));
  await visible(owner.getByRole("alert").getByText("Groq API key", { exact: false }));
  await owner.getByRole("alert").getByRole("link", { name: "到設定", exact: true }).click();
  const key = owner.getByLabel("Groq API key", { exact: true });
  await key.fill("gsk_not_the_right_key_0000");
  await owner.getByRole("button", { name: "儲存 Groq API key" }).click();
  await visible(owner.getByRole("alert").getByText("不能用", { exact: false }));
  await key.fill(FAKE_GROQ_KEY);
  await owner.getByRole("button", { name: "儲存 Groq API key" }).click();
  await visible(owner.getByText(`gsk_…${FAKE_GROQ_KEY.slice(-4)}`));
  equal(await (await h.api("/api/settings/groq")).json(), { model: "whisper-large-v3" }, "the server keeps the model alone, no key");
  // Claude's key, which tidies the transcript, is this browser's too
  await keepAiKeys(h, owner, { claude: FAKE_CLAUDE_KEY });
  // translated before its transcript was made, as it could be before (here through the API, which still takes it)
  const started = await h.api(`/api/articles/${articleId}/translate`, { method: "POST", headers: { "x-think-key-anthropic": FAKE_CLAUDE_KEY } });
  equal(started.ok, true, "translated through the API");
  const inbox = async () => (await (await h.api(`/api/inbox/${articleId}`)).json()) as { translatedAt?: number; body: string };
  await eventually(async () => (await inbox()).translatedAt !== undefined, true, "translated");

  await owner.goto(articleUrl);
  equal(await owner.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "translated, still without its transcript: no 翻譯");
  // the keys go with the request that starts it: the one that hears and the one that tidies, no other
  const keyed: string[][] = [];
  const watch = (r: { url(): string; headers(): Record<string, string> }) => {
    const keys = Object.keys(r.headers()).filter((k) => k.startsWith("x-think-key-")).sort();
    if (keys.length) keyed.push([new URL(r.url()).pathname.replace(/^.*\//, ""), ...keys]);
  };
  owner.on("request", watch);
  const tidiedBefore = h.claude.keys.length;
  await owner.getByRole("button", { name: "產生逐字稿" }).click();
  await visible(owner.getByRole("status").getByText(/下載音檔中|轉文字中|整理段落|排隊中/));
  const body = owner.locator(".article-read .article-body");
  await visible(body.locator("p", { hasText: "And it goes on." }));
  await visible(body.locator("p", { hasText: "Piece of" }));
  for (const said of ["And it goes on.", "Piece of"]) {
    equal((await body.locator("p", { hasText: said }).innerText()).includes("："), false, "who speaks is not told");
  }
  equal(await body.locator(".transcript-time").count(), 2, "both lines have their time");
  equal(await owner.getByRole("button", { name: "產生逐字稿" }).count(), 0, "made once");
  equal(h.groq.requests.length, 1, "a short episode goes to Groq whole");
  equal(h.groq.requests[0]!.bytes, bytes, "the whole audio, as it is");
  equal(h.openai.speech.length, 0, "with a Groq model chosen, nothing goes to OpenAI");
  owner.off("request", watch);
  equal(keyed, [["transcribe", "x-think-key-anthropic", "x-think-key-groq"]], "the Groq and Claude keys went with 產生逐字稿 alone");
  equal(h.claude.keys.length > tidiedBefore && h.claude.keys.slice(tidiedBefore).every((k) => k === FAKE_CLAUDE_KEY), true, "Claude tidied it with the browser's key");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/podcast-transcribed.png` });

  // the transcript came in after it was translated: 翻譯 again, so the transcript is in Chinese too
  equal(await bar.getByRole("button").allInnerTexts(), ["AI 簡介", "翻譯", "略過", "放到文件 ▾"], "翻譯 takes 產生逐字稿's place once the transcript is in");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/podcast-translate-bar.png` });
  await owner.getByRole("button", { name: "翻譯", exact: true }).click();
  // (the fake puts 譯： before each line, its time too)
  await eventually(async () => (await body.locator("p", { hasText: "And it goes on." }).innerText()).includes("譯："), true, "the transcript is translated");
  equal(await owner.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "translated with its transcript: not again");
  await owner.goto(`${h.baseUrl}/inbox`);
  await visible(entry.getByRole("button", { name: "已翻譯" }));
  equal(await entry.getByRole("button", { name: "翻譯", exact: true }).count(), 0, "nor from its card");
}

/** a phone's bar, at the foot of the screen: 產生逐字稿 is in it with the others, on one line, even on a narrow one */
async function onAPhone(h: Harness, articleUrl: string) {
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(articleUrl);
  const buttons = phone.locator(".inbox-article-actions.top").getByRole("button");
  await visible(buttons.filter({ hasText: "產生逐字稿" }));
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/podcast-transcribe-bar-phone.png` });
  for (const width of [375, 320]) {
    await phone.setViewportSize({ width, height: 700 });
    const boxes = await buttons.evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, height: r.height }; }));
    equal(boxes.length, 4, `${width}: four buttons`);
    equal(boxes.every((b, i) => b.top === boxes[0]!.top && b.height >= 44 && b.left >= (boxes[i - 1]?.right ?? 0) && b.right <= width), true,
      `${width}: side by side, inside the screen, a finger's height`);
  }
  await phone.context().close();
}

async function transcribedByOpenAi(h: Harness, owner: Awaited<ReturnType<Harness["newPage"]>>, bytes: number) {
  await owner.goto(`${h.baseUrl}/inbox`);
  const entry = owner.locator(".inbox-item", { hasText: "第 49 集" });
  // this one in 文件 first
  await entry.getByRole("button", { name: "放到文件" }).click();
  await owner.getByRole("menuitem", { name: "未分類" }).click();
  await visible(owner.getByRole("status").getByText("已放到文件", { exact: false }));
  await owner.getByRole("status").getByRole("button", { name: "打開" }).click();
  await visible(owner.locator(".article-read").getByRole("heading", { name: "第 49 集：用 OpenAI 轉", level: 1 }));
  const articleUrl = owner.url();

  // OpenAI's Whisper chosen on the settings page, before there is an OpenAI key: it says so there
  await owner.goto(`${h.baseUrl}/settings/speech`);
  const model = owner.locator("#speech-model");
  equal((await model.locator("option[value='whisper-1']").innerText()).includes("還沒設 key"), true, "whisper-1 says it has no key yet");
  await model.selectOption("whisper-1");
  await visible(owner.getByRole("alert").getByText("這個瀏覽器還沒設 OpenAI API key", { exact: false }));
  if (SHOTS) {
    await model.scrollIntoViewIfNeeded();
    await owner.waitForTimeout(600); // the splash fades out
    await owner.screenshot({ path: `${SHOTS}/podcast-openai-settings.png` });
  }
  equal(((await (await h.api("/api/settings/groq")).json()) as { model: string }).model, "whisper-1", "the choice is kept");

  // 1. no OpenAI key: the reader says where to set one, and nothing is sent anywhere
  await owner.goto(articleUrl);
  await owner.getByRole("button", { name: "產生逐字稿" }).click();
  await visible(owner.getByRole("alert").getByText("這台裝置還沒設 key", { exact: false }));
  await visible(owner.getByRole("alert").getByText("OpenAI API key", { exact: false }));
  equal(await owner.getByRole("alert").getByRole("link", { name: "到設定", exact: true }).count(), 1, "a link to the settings page");
  equal(h.openai.speech.length, 0, "nothing sent to OpenAI");
  equal(h.groq.requests.length, 1, "nor to Groq");

  // 2. an OpenAI account with no credit left: said so, and not tried again by itself
  await keepAiKeys(h, owner, { openai: FAKE_OPENAI_NO_QUOTA_KEY });
  await owner.goto(articleUrl);
  await owner.getByRole("button", { name: "產生逐字稿" }).click();
  await visible(owner.getByRole("alert").getByText("OpenAI 帳戶的額度用完了", { exact: false }));
  const failed = await (await h.api(new URL(articleUrl).pathname.replace("/read/", "/api/articles/") + "/transcription")).text();
  equal(failed.includes(FAKE_OPENAI_NO_QUOTA_KEY), false, "the failure does not say the key");

  // 3. a working OpenAI key: 再試一次 sends the audio to OpenAI's whisper-1, and the transcript is written into the article
  // (the server kept nothing of the first try's key: 再試一次 sends the one this browser has now)
  await keepAiKeys(h, owner, { openai: FAKE_OPENAI_KEY });
  await owner.goto(articleUrl);
  const retried: string[] = [];
  owner.on("request", (r) => { if (r.headers()["x-think-key-openai"]) retried.push(`${new URL(r.url()).pathname.replace(/^.*\//, "")} ${r.headers()["x-think-key-openai"]}`); });
  const speechBefore = h.openai.speech.length;
  await owner.getByRole("alert").getByRole("button", { name: "再試一次" }).click();
  const body = owner.locator(".article-read .article-body");
  await visible(body.locator("p", { hasText: `Piece of ${bytes} bytes` }));
  equal(await body.locator(".transcript-time").count(), 2, "both lines have their time");
  equal(await owner.getByRole("button", { name: "產生逐字稿" }).count(), 0, "made once");
  const sent = h.openai.speech.filter((r) => r.bytes === bytes);
  equal(sent.length >= 1 && sent.every((r) => r.model === "whisper-1" && r.format === "verbose_json"), true, "the audio went to whisper-1, for timed segments");
  equal(h.groq.requests.length, 1, "Groq heard nothing of it");
  equal(retried, [`transcribe ${FAKE_OPENAI_KEY}`], "再試一次 sent the key again, the one this browser has now");
  equal(h.openai.speech.length > speechBefore, true, "and OpenAI heard the audio with it");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/podcast-transcribed-openai.png` });
}
