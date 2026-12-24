import { describe, it, expect } from "vitest";
import { clock, cuesOf, paragraphsOf, transcriptMarkdown } from "../../src/domain/transcript";

describe("cuesOf", () => {
  it("reads WebVTT, with its voices, cue ids, notes and inline tags", () => {
    const vtt = `WEBVTT - The Room

NOTE made by hand

intro
00:00:00.500 --> 00:00:04.000 align:start
<v Dave Farley>Hello and <i>welcome</i>.</v>

00:04.000 --> 00:07.250
<v.loud Patrick Debois>Thanks <00:00:05.000><c>for having me</c>.

01:02:03.000 --> 01:02:05.000
Plain line one
plain line two
`;
    expect(cuesOf(vtt, "text/vtt")).toEqual([
      { start: 0.5, end: 4, speaker: "Dave Farley", text: "Hello and welcome." },
      { start: 4, end: 7.25, speaker: "Patrick Debois", text: "Thanks for having me." },
      { start: 3723, end: 3725, text: "Plain line one plain line two" },
    ]);
  });

  it("reads SRT", () => {
    const srt = "1\r\n00:00:01,000 --> 00:00:02,500\r\nFirst <b>line</b>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n第二句\r\n";
    expect(cuesOf(srt, "application/x-subrip")).toEqual([
      { start: 1, end: 2.5, text: "First line" },
      { start: 3, end: 4, text: "第二句" },
    ]);
    expect(cuesOf(srt, "application/srt")).toHaveLength(2);
  });

  it("reads the podcast namespace's JSON, its speakers included", () => {
    const json = JSON.stringify({ version: "1.0.0", segments: [
      { speaker: "Dave", startTime: 0, endTime: 0.4, body: "Hello" },
      { startTime: 0.4, endTime: 0.9, body: "world." },
      { speaker: "Dave", startTime: "x", body: "bad" },
      { startTime: 1, endTime: 2, body: "  " },
    ] });
    expect(cuesOf(json, "application/json")).toEqual([
      { start: 0, end: 0.4, speaker: "Dave", text: "Hello" },
      { start: 0.4, end: 0.9, text: "world." },
    ]);
  });

  it("reads nothing out of what it cannot read", () => {
    expect(cuesOf("not json", "application/json")).toEqual([]);
    expect(cuesOf("{}", "application/json")).toEqual([]);
    expect(cuesOf("hello", "text/vtt")).toEqual([]);
  });
});

describe("paragraphsOf", () => {
  it("joins a speaker's lines into a paragraph, starting another when someone else speaks", () => {
    expect(paragraphsOf([
      { start: 0, end: 1, speaker: "A", text: "Hello" },
      { start: 1, end: 2, speaker: "A", text: "world." },
      { start: 2, end: 3, speaker: "B", text: "你好" },
      { start: 3, end: 4, speaker: "B", text: "世界。" },
    ])).toEqual([
      { start: 0, speaker: "A", text: "Hello world." },
      { start: 2, speaker: "B", text: "你好世界。" },
    ]);
  });

  it("starts another paragraph at the end of a sentence once one runs long, and cuts one that runs far too long", () => {
    const cues = Array.from({ length: 30 }, (_, i) => ({ start: i * 10, end: i * 10 + 10, text: i % 3 === 2 ? `s${i}.` : `w${i}` }));
    const ps = paragraphsOf(cues, { seconds: 30 });
    expect(ps.map((p) => p.start)).toEqual([0, 30, 60, 90, 120, 150, 180, 210, 240, 270]);
    expect(ps[0]!.text).toBe("w0 w1 s2.");
    const run = Array.from({ length: 20 }, (_, i) => ({ start: i * 10, end: i * 10 + 10, text: `w${i}` }));
    expect(paragraphsOf(run, { seconds: 30 }).map((p) => p.start)).toEqual([0, 60, 120, 180]);
  });
});

describe("transcriptMarkdown", () => {
  it("writes a Transcript heading over lines that start with their time in bold, as the reader follows them", () => {
    expect(transcriptMarkdown([
      { start: 0.5, speaker: "Dave *F*", text: "Hi [[x|y]] {{red|z}} <b> `c` _u_ \\" },
      { start: 3723.9, text: "Later." },
    ])).toBe(
      "## Transcript\n\n"
      + "**0:00** · **Dave \\*F\\***：Hi \\[\\[x|y\\]\\] {\\{red|z}} \\<b> \\`c\\` \\_u\\_ \\\\\n\n"
      + "**1:02:03** · Later.\n",
    );
    expect(transcriptMarkdown([])).toBe("");
  });

  it("tells times as the reader reads them", () => {
    expect([0, 59.9, 60, 605, 3599, 3600, 36000].map(clock)).toEqual(["0:00", "0:59", "1:00", "10:05", "59:59", "1:00:00", "10:00:00"]);
  });
});

import { hasTranscript, heardChunks, heardLines, heardParagraphs, organizedParagraphs } from "../../src/domain/transcript";

describe("tidying what speech to text heard", () => {
  const heard = [
    { start: 0, end: 3, text: "hello and welcome to the show" },
    { start: 3.2, end: 6, text: "today my guest is pat" },
    { start: 6.5, end: 9, text: "thanks dave great to be here" },
    { start: 9.4, end: 12, text: "so tell me about devops" },
  ];

  it("cuts the segments into runs of about a size, never splitting one", () => {
    expect(heardChunks(heard, 55).map((c) => c.map((h) => h.start))).toEqual([[0, 3.2], [6.5, 9.4]]);
    expect(heardChunks(heard, 10).map((c) => c.length)).toEqual([1, 1, 1, 1]);
    expect(heardChunks(heard, 10_000)).toEqual([heard]);
    expect(heardChunks([], 10)).toEqual([]);
    expect(heardLines(heard.slice(0, 2))).toBe("[0.0] hello and welcome to the show\n[3.2] today my guest is pat");
  });

  it("takes Claude's paragraphs when they start at heard times and say what was heard, never naming who speaks", () => {
    const answer = "[0.0] Hello and welcome to the show. Today my guest is Pat.\n\n[6.5] Thanks, Dave, great to be here.\n[9.4] So, tell me about DevOps?";
    expect(organizedParagraphs(answer, heard)).toEqual([
      { start: 0, text: "Hello and welcome to the show. Today my guest is Pat." },
      { start: 6.5, text: "Thanks, Dave, great to be here." },
      { start: 9.4, text: "So, tell me about DevOps?" },
    ]);
    // a name Claude puts first anyway stays in the words: no speaker is made of it
    expect(organizedParagraphs("[0] Dave: hello and welcome to the show today my guest is pat thanks dave great to be here so tell me about devops", heard))
      .toEqual([{ start: 0, text: "Dave: hello and welcome to the show today my guest is pat thanks dave great to be here so tell me about devops" }]);
  });

  it("refuses paragraphs at times never heard, out of order, missing words or adding them", () => {
    const all = "hello and welcome to the show today my guest is pat thanks dave great to be here so tell me about devops";
    expect(organizedParagraphs(`[0.0] ${all}`, heard)).not.toBeNull();
    expect(organizedParagraphs(`[1.0] ${all}`, heard)).toBeNull();
    expect(organizedParagraphs(`[0.0] hello\n[6.5] ${all}\n[3.2] x`, heard)).toBeNull();
    expect(organizedParagraphs("[0.0] hello and welcome to the show", heard)).toBeNull();
    expect(organizedParagraphs(`[0.0] ${all} and a great deal more that nobody ever said on the show`, heard)).toBeNull();
    expect(organizedParagraphs(`Here is the transcript:\n[0.0] ${all}`, heard)).toBeNull();
    expect(organizedParagraphs("", heard)).toBeNull();
  });

  it("shows what was heard in half-minute paragraphs when nothing tidies it", () => {
    expect(heardParagraphs(heard)).toEqual([{ start: 0, text: "hello and welcome to the show today my guest is pat thanks dave great to be here so tell me about devops" }]);
  });

  it("knows an article that has a transcript", () => {
    expect(hasTranscript("notes\n\n## Transcript\n\n**0:00** · hi")).toBe(true);
    expect(hasTranscript("notes about the Transcript heading")).toBe(false);
    expect(hasTranscript("notes\n\n## Transcript\n\nRead it on our site.")).toBe(false);
    expect(hasTranscript("## Transcript\n\n**1:02:03** · later")).toBe(true);
  });
});
