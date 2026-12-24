import { describe, it, expect } from "vitest";
import { findFeedLinks, parseFeed, parseOpml } from "../src/infrastructure/web/feed-parse";

const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>好部落格 &amp; 朋友</title><link>https://blog.example.com/</link>
  <item>
    <title>第一篇</title><link>https://blog.example.com/1</link><guid isPermaLink="false">post-1</guid>
    <description><![CDATA[<p>這是<b>摘要</b>，<script>x()</script>內容。</p>]]></description>
    <pubDate>Tue, 10 Jun 2025 04:00:00 GMT</pubDate>
  </item>
  <item><title>沒有 guid</title><link>/2</link><description>${"字".repeat(400)}</description></item>
  <item><title>沒有連結</title><guid>x</guid></item>
</channel></rss>`;

const atom = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">Atom 站</title>
  <link rel="self" href="https://atom.example.com/feed.xml"/><link rel="alternate" href="https://atom.example.com/"/>
  <entry>
    <title type="html">&lt;i&gt;A&lt;/i&gt; 篇</title><id>urn:uuid:1</id>
    <link rel="replies" href="https://atom.example.com/a#comments"/><link href="https://atom.example.com/a"/>
    <published>2025-01-02T03:04:05Z</published><updated>2025-02-01T00:00:00Z</updated>
    <summary>簡短</summary><content type="html">&lt;p&gt;很長的內容&lt;/p&gt;</content>
  </entry>
</feed>`;

const rdf = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel rdf:about="https://rdf.example.com/"><title>RDF 站</title><link>https://rdf.example.com/</link></channel>
  <item rdf:about="https://rdf.example.com/1"><title>R1</title><link>https://rdf.example.com/1</link><dc:date>2025-03-04T05:06:07+08:00</dc:date></item>
</rdf:RDF>`;

describe("parseFeed", () => {
  it("reads RSS 2.0: title, site, items with plain-text summaries", () => {
    const feed = parseFeed(rss, "https://blog.example.com/feed")!;
    expect(feed.title).toBe("好部落格 & 朋友");
    expect(feed.siteUrl).toBe("https://blog.example.com/");
    expect(feed.items).toHaveLength(2);
    expect(feed.items[0]).toEqual({
      guid: "post-1", url: "https://blog.example.com/1", title: "第一篇", summary: "這是摘要，內容。",
      publishedAt: Date.UTC(2025, 5, 10, 4),
    });
    expect(feed.items[1]).toMatchObject({ guid: "https://blog.example.com/2", url: "https://blog.example.com/2", title: "沒有 guid" });
    expect(Array.from(feed.items[1]!.summary)).toHaveLength(300);
    expect(feed.items[1]).not.toHaveProperty("publishedAt");
  });

  it("reads Atom, taking the alternate link and the published date", () => {
    const feed = parseFeed(atom, "https://atom.example.com/feed.xml")!;
    expect(feed).toMatchObject({ title: "Atom 站", siteUrl: "https://atom.example.com/" });
    expect(feed.items).toEqual([{
      guid: "urn:uuid:1", url: "https://atom.example.com/a", title: "A 篇", summary: "簡短", content: "<p>很長的內容</p>", publishedAt: Date.UTC(2025, 0, 2, 3, 4, 5),
    }]);
  });

  it("reads RSS 1.0 (RDF)", () => {
    const feed = parseFeed(rdf, "https://rdf.example.com/rss")!;
    expect(feed.title).toBe("RDF 站");
    expect(feed.items).toEqual([{ guid: "https://rdf.example.com/1", url: "https://rdf.example.com/1", title: "R1", summary: "", publishedAt: Date.UTC(2025, 2, 3, 21, 6, 7) }]);
  });

  it("keeps an entry's full text as HTML, from the full-text field when the feed has one", () => {
    const rss2 = parseFeed(`<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><link>https://x.example/p</link>
      <description>短的</description><content:encoded><![CDATA[<p>全文 <a href="/q">連結</a></p>]]></content:encoded></item></channel></rss>`, "https://x.example/rss")!;
    expect(rss2.items[0]).toMatchObject({ summary: "短的", content: `<p>全文 <a href="/q">連結</a></p>` });
    // a description or summary alone is often a teaser: never taken for the full text
    const teaser = parseFeed(`<rss><channel><item><link>https://x.example/p</link><description>開頭…</description></item></channel></rss>`, "https://x.example/rss")!;
    expect(teaser.items[0]).not.toHaveProperty("content");
    const text = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><link href="https://x.example/a"/>
      <content type="text">a &lt;b&gt; c</content></entry></feed>`, "https://x.example/feed")!;
    expect(text.items[0]!.content).toBe("a &lt;b&gt; c");
    const xhtml = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><link href="https://x.example/a"/>
      <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>XHTML <b>全文</b></p></div></content></entry></feed>`, "https://x.example/feed")!;
    expect(xhtml.items[0]!.content).toContain("<b>全文</b>");
    expect(xhtml.items[0]!.content).not.toContain("<div");
  });

  it("names an untitled feed and items by their address", () => {
    const feed = parseFeed(`<rss><channel><item><link>https://x.example/p</link></item></channel></rss>`, "https://x.example/rss")!;
    expect(feed.title).toBe("x.example");
    expect(feed.items[0]!.title).toBe("https://x.example/p");
  });

  it("clips long titles", () => {
    const feed = parseFeed(`<rss><channel><title>${"站".repeat(500)}</title><item><title>${"題".repeat(500)}</title><link>https://x.example/p</link></item></channel></rss>`, "https://x.example/rss")!;
    expect(Array.from(feed.title)).toHaveLength(200);
    expect(Array.from(feed.items[0]!.title)).toHaveLength(200);
  });

  it("answers undefined for what is not a feed", () => {
    expect(parseFeed("<html><body>hi</body></html>", "https://x.example/")).toBeUndefined();
    expect(parseFeed("not xml at all", "https://x.example/")).toBeUndefined();
  });

  it("keeps only http(s) links", () => {
    const feed = parseFeed(`<rss><channel><item><title>a</title><link>javascript:alert(1)</link></item></channel></rss>`, "https://x.example/")!;
    expect(feed.items).toEqual([]);
  });
});

const podcast = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
  <title>The Room</title><link>https://rss.example/podcasts/room</link>
  <item>
    <title>Ep. 47</title><link>https://rss.example/podcasts/room/47</link><guid isPermaLink="false">g-47</guid>
    <description><![CDATA[<p>Show <b>notes</b></p>]]></description>
    <enclosure url="https://cdn.example/47.mp3" length="70161696" type="audio/mpeg"/>
    <itunes:duration>4385</itunes:duration>
    <podcast:transcript url="https://cdn.example/47.html" type="text/html"/>
    <podcast:transcript url="https://cdn.example/47.srt" type="application/x-subrip"/>
    <podcast:transcript url="https://cdn.example/47.vtt" type="text/vtt"/>
  </item>
  <item>
    <title>No link</title><guid>g-46</guid>
    <enclosure url="https://cdn.example/46.m4a?x=1" type="audio/x-m4a"/>
    <itunes:duration>1:02:03</itunes:duration>
    <podcast:transcript url="https://cdn.example/46.json" type="application/json"/>
    <podcast:transcript url="https://cdn.example/46.vtt" type="text/vtt"/>
  </item>
  <item>
    <title>Untyped</title><link>https://rss.example/podcasts/room/45</link>
    <enclosure url="https://cdn.example/45.MP3"/><itunes:duration>12:05</itunes:duration>
    <description>notes</description><content:encoded><![CDATA[<p>Full</p>]]></content:encoded>
  </item>
  <item>
    <title>A video, not audio</title><link>https://rss.example/podcasts/room/44</link>
    <enclosure url="https://cdn.example/44.mp4" type="video/mp4"/><itunes:duration>abc</itunes:duration>
    <podcast:transcript url="https://cdn.example/44.txt" type="text/plain"/>
  </item>
</channel></rss>`;

describe("parseFeed: podcasts", () => {
  it("reads an episode's audio, length and transcript, its notes as its full text", () => {
    const feed = parseFeed(podcast, "https://rss.example/feed.xml")!;
    expect(feed.items[0]).toEqual({
      guid: "g-47", url: "https://rss.example/podcasts/room/47", title: "Ep. 47", summary: "Show notes",
      content: "<p>Show <b>notes</b></p>",
      audio: { url: "https://cdn.example/47.mp3", type: "audio/mpeg", bytes: 70161696 }, durationSec: 4385,
      transcript: { url: "https://cdn.example/47.vtt", type: "text/vtt" },
    });
  });

  it("takes an episode with no link by its audio's address; h:mm:ss lengths; JSON transcripts first", () => {
    const feed = parseFeed(podcast, "https://rss.example/feed.xml")!;
    expect(feed.items[1]).toMatchObject({
      guid: "g-46", url: "https://cdn.example/46.m4a?x=1", audio: { url: "https://cdn.example/46.m4a?x=1", type: "audio/x-m4a" },
      durationSec: 3723, transcript: { url: "https://cdn.example/46.json", type: "application/json" },
    });
    expect(feed.items[1]!.audio).not.toHaveProperty("bytes");
  });

  it("knows audio without a type by its extension; keeps the full-text field over the notes", () => {
    const feed = parseFeed(podcast, "https://rss.example/feed.xml")!;
    expect(feed.items[2]).toMatchObject({ audio: { url: "https://cdn.example/45.MP3" }, durationSec: 725, content: "<p>Full</p>" });
    expect(feed.items[2]).not.toHaveProperty("transcript");
  });

  it("leaves out what is not audio, lengths it cannot read and transcripts without times", () => {
    const feed = parseFeed(podcast, "https://rss.example/feed.xml")!;
    expect(feed.items[3]).not.toHaveProperty("audio");
    expect(feed.items[3]).not.toHaveProperty("durationSec");
    expect(feed.items[3]).not.toHaveProperty("transcript");
    expect(feed.items[3]).not.toHaveProperty("content");
  });

  it("reads Atom enclosures", () => {
    const feed = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><link href="https://x.example/a"/>
      <link rel="enclosure" type="audio/mpeg" length="12" href="https://x.example/a.mp3"/></entry></feed>`, "https://x.example/feed")!;
    expect(feed.items[0]).toMatchObject({ url: "https://x.example/a", audio: { url: "https://x.example/a.mp3", type: "audio/mpeg", bytes: 12 } });
  });

  it("keeps only http(s) audio and transcripts", () => {
    const feed = parseFeed(`<rss xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><item><link>https://x.example/p</link>
      <enclosure url="file:///etc/passwd" type="audio/mpeg"/><podcast:transcript url="javascript:x" type="text/vtt"/></item></channel></rss>`, "https://x.example/")!;
    expect(feed.items[0]).not.toHaveProperty("audio");
    expect(feed.items[0]).not.toHaveProperty("transcript");
  });
});

describe("parseFeed: images", () => {
  const rssOf = (items: string) => parseFeed(`<rss xmlns:media="http://search.yahoo.com/mrss/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
    xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>T</title>${items}</channel></rss>`, "https://x.example/feed")!;
  const at = (i: number, items: string) => rssOf(items).items[i]?.image;

  it("takes media:thumbnail, then a media:content image (also in a media:group), absolute", () => {
    expect(at(0, `<item><link>https://x.example/1</link><media:content url="/big.jpg" medium="image"/>
      <media:thumbnail url="/thumb.jpg"/></item>`)).toBe("https://x.example/thumb.jpg");
    expect(at(0, `<item><link>https://x.example/1</link><media:content url="https://cdn.example/v.mp4" type="video/mp4"/>
      <media:content url="https://cdn.example/a.png" type="image/png"/></item>`)).toBe("https://cdn.example/a.png");
    expect(at(0, `<item><link>https://x.example/1</link><media:group><media:content url="https://cdn.example/g.webp"/></media:group></item>`))
      .toBe("https://cdn.example/g.webp");
  });

  it("takes an image enclosure, an episode's itunes:image, an Atom image enclosure", () => {
    expect(at(0, `<item><link>https://x.example/1</link><enclosure url="https://cdn.example/e.jpg" type="image/jpeg" length="1"/></item>`))
      .toBe("https://cdn.example/e.jpg");
    expect(at(0, `<item><link>https://x.example/1</link><enclosure url="https://cdn.example/1.mp3" type="audio/mpeg"/>
      <itunes:image href="https://cdn.example/ep.png"/></item>`)).toBe("https://cdn.example/ep.png");
    const atom = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><link href="https://x.example/a"/>
      <link rel="enclosure" type="image/png" href="https://x.example/a.png"/><content type="html">&lt;p&gt;x&lt;/p&gt;</content></entry></feed>`,
      "https://x.example/feed")!;
    expect(atom.items[0]!.image).toBe("https://x.example/a.png");
  });

  it("else takes the first picture in the entry's text (not a tracking pixel), relative to the entry", () => {
    expect(at(0, `<item><link>https://blog.example/posts/1</link><description><![CDATA[<p>hi</p>
      <img src="https://t.example/pixel.gif" width="1" height="1"><img src="img/cover.jpg" alt=""><img src="/second.jpg">]]></description></item>`))
      .toBe("https://blog.example/posts/img/cover.jpg");
    expect(at(0, `<item><link>https://x.example/1</link><description>short</description>
      <content:encoded><![CDATA[<figure><img src="https://cdn.example/c.jpg"></figure>]]></content:encoded></item>`))
      .toBe("https://cdn.example/c.jpg");
  });

  it("has no image when there is none, or it is not http(s)", () => {
    const feed = rssOf(`<item><link>https://x.example/1</link><description>just words</description></item>
      <item><link>https://x.example/2</link><media:thumbnail url="javascript:alert(1)"/>
        <description><![CDATA[<img src="data:image/png;base64,AAAA">]]></description></item>`);
    expect(feed.items[0]).not.toHaveProperty("image");
    expect(feed.items[1]).not.toHaveProperty("image");
  });
});

describe("findFeedLinks", () => {
  it("finds the feeds a page announces, absolute", () => {
    const html = `<html><head>
      <link rel="alternate" type="application/rss+xml" title="文章" href="/feed.xml">
      <link rel="alternate" type="application/atom+xml" href="https://other.example/atom">
      <link rel="alternate" hreflang="en" href="/en/">
      <link rel="stylesheet" href="/s.css"></head></html>`;
    expect(findFeedLinks(html, "https://blog.example.com/post/1")).toEqual(["https://blog.example.com/feed.xml", "https://other.example/atom"]);
    expect(findFeedLinks("<html></html>", "https://x.example/")).toEqual([]);
  });
});

describe("parseOpml", () => {
  it("lists every subscription, nested or not, once", () => {
    const opml = `<?xml version="1.0"?><opml version="2.0"><head><title>訂閱</title></head><body>
      <outline text="科技"><outline type="rss" text="A" title="A 站" xmlUrl="https://a.example/feed" htmlUrl="https://a.example/"/>
        <outline type="rss" text="B" xmlUrl="https://b.example/rss"/></outline>
      <outline type="rss" text="A again" xmlUrl="https://a.example/feed"/>
      <outline text="沒有網址"/></body></opml>`;
    expect(parseOpml(opml)).toEqual([{ url: "https://a.example/feed", title: "A 站" }, { url: "https://b.example/rss", title: "B" }]);
    expect(parseOpml("<html/>")).toEqual([]);
  });
});

describe("parseFeed: YouTube", () => {
  it("takes a YouTube video's media:description as its summary", () => {
    const feed = parseFeed(`<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
      <title>Flutter Community</title><link rel="alternate" href="https://www.youtube.com/channel/UCx"/>
      <entry><id>yt:video:abc</id><yt:videoId>abc</yt:videoId><title>Humpday Q&amp;A</title>
        <link rel="alternate" href="https://www.youtube.com/watch?v=abc"/><published>2026-11-26T06:51:49+00:00</published>
        <media:group><media:title>Humpday Q&amp;A</media:title><media:content url="https://www.youtube.com/v/abc" type="application/x-shockwave-flash"/>
          <media:thumbnail url="https://i1.ytimg.com/vi/abc/hqdefault.jpg" width="480" height="360"/>
          <media:description>Come chat about Dart &amp; Flutter
with experts!</media:description></media:group>
      </entry></feed>`, "https://www.youtube.com/feeds/videos.xml?channel_id=UCx")!;
    expect(feed.items[0]).toMatchObject({
      url: "https://www.youtube.com/watch?v=abc", title: "Humpday Q&A", summary: "Come chat about Dart & Flutter with experts!",
      image: "https://i1.ytimg.com/vi/abc/hqdefault.jpg", publishedAt: Date.parse("2026-11-26T06:51:49Z"),
    });
  });

  it("reads an RSSHub video with an invalid date and a player for its description: no date, its picture", () => {
    const feed = parseFeed(`<rss version="2.0"><channel><title>Flutter Community - YouTube</title><link>https://www.youtube.com/channel/UCx</link>
      <item><title>Flutter In Africa</title>
        <description><![CDATA[<iframe id="ytplayer" type="text/html" width="640" height="360" src="https://www.youtube-nocookie.com/embed/abc" frameborder="0" allowfullscreen></iframe>]]></description>
        <link>https://www.youtube.com/watch?v=abc</link><guid isPermaLink="false">https://www.youtube.com/watch?v=abc</guid>
        <pubDate>Invalid Date</pubDate><enclosure url="https://i.ytimg.com/vi/abc/maxresdefault.jpg" type="image/jpeg"/></item>
    </channel></rss>`, "https://rss.example/youtube/channel/UCx")!;
    expect(feed.items).toEqual([{
      guid: "https://www.youtube.com/watch?v=abc", url: "https://www.youtube.com/watch?v=abc", title: "Flutter In Africa", summary: "",
      image: "https://i.ytimg.com/vi/abc/maxresdefault.jpg",
    }]);
  });
});
