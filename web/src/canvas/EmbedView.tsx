import { memo, useMemo, useState, type ReactNode } from "react";
import { parseEmbedUrl, youtubeThumbnail } from "@think/shared";
import { t } from "../i18n";

/** a privacy-enhanced player: YouTube sets no cookies until the video is played */
const playerSrc = (videoId: string, start?: number) =>
  `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1${start ? `&start=${start}` : ""}`;

/** what a framed page may do: run, keep its own login, open links in new tabs; never navigate this site away */
const PAGE_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

const OpenLink = ({ url }: { url: string }) => (
  <a className="embed-open" href={url} target="_blank" rel="noopener noreferrer">{t("canvas.openTab")}</a>
);

/** under what the card shows: its name over where it is from and what it is, then what can be done with it */
const Foot = ({ name, host, kind, url, children }: { name: string; host: string; kind: string; url: string; children?: ReactNode }) => (
  <footer className="embed-foot">
    <div className="embed-name">
      <span className="embed-title" title={name}>{name}</span>
      <span className="embed-host"><span>{host}</span> · {kind}</span>
    </div>
    <OpenLink url={url} />
    {children}
  </footer>
);

const PlayIcon = () => (
  <svg width="56" height="40" viewBox="0 0 56 40" aria-hidden>
    <rect width="56" height="40" rx="10" fill="rgba(31,42,68,.82)" />
    <path d="M23 13v14l12-7z" fill="#fff" />
  </svg>
);
const GlobeIcon = () => (
  <svg width="28" height="28" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden>
    <circle cx="10" cy="10" r="7" />
    <path d="M3 10h14M10 3c2 2.2 2.8 4.5 2.8 7s-.8 4.8-2.8 7c-2-2.2-2.8-4.5-2.8-7S8 5.2 10 3Z" />
  </svg>
);

/**
 * A web page or video on the canvas, as every card is laid out: what it shows on top, its name and where it is from
 * under it. Nothing is framed until asked: a video shows its thumbnail and a page a link card, so a space opens as fast with many embeds as without (P1). Opening one is not saved.
 */
function EmbedViewInner({ url, title }: { url: string; title: string }) {
  const target = useMemo(() => parseEmbedUrl(url), [url]);
  const [live, setLive] = useState(false);
  if (!target) return <div className="embed embed-invalid">{t("canvas.cantShow")}</div>;

  if (target.kind === "youtube") {
    const name = title.trim() || t("canvas.youtube");
    return (
      <div className="embed youtube">
        <div className="embed-body">
          {live
            // the site sends no Referer off its own pages (Referrer-Policy: same-origin); without one YouTube refuses to
            // play (error 153), so the player is told the site, and only the site
            ? <iframe className="embed-frame" src={playerSrc(target.videoId, target.start)} title={name}
                referrerPolicy="strict-origin-when-cross-origin"
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
            : <>
                <img src={youtubeThumbnail(target.videoId)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                <button className="embed-play" aria-label={t("canvas.play")} title={t("canvas.play")} onClick={() => setLive(true)}><PlayIcon /></button>
              </>}
        </div>
        <Foot name={name} host={target.host} kind={t("canvas.video")} url={target.url} />
      </div>
    );
  }

  const name = title.trim() || target.host;
  if (live) {
    return (
      <div className="embed web live">
        <iframe className="embed-frame" src={target.url} title={name} sandbox={PAGE_SANDBOX}
          referrerPolicy="strict-origin-when-cross-origin" />
        <p className="embed-hint">{t("canvas.blankHint")}</p>
        <Foot name={name} host={target.host} kind={t("canvas.webPage")} url={target.url}>
          <button className="embed-toggle" onClick={() => setLive(false)}>{t("canvas.collapse")}</button>
        </Foot>
      </div>
    );
  }
  return (
    <div className="embed web">
      <div className="embed-card">
        <GlobeIcon />
        <strong className="embed-title" title={name}>{name}</strong>
        <span className="embed-host"><span>{target.host}</span>{" "}{t("canvas.webPageDot")}</span>
        <div className="embed-actions">
          <OpenLink url={target.url} />
          <button className="embed-toggle" onClick={() => setLive(true)}>{t("canvas.expand")}</button>
        </div>
      </div>
    </div>
  );
}

/** Excalidraw re-renders every mounted embeddable on each frame; only the link and title should cost a render (P1) */
export const EmbedView = memo(EmbedViewInner, (a, b) => a.url === b.url && a.title === b.title);
