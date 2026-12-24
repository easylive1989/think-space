import { useEffect } from "react";
import { Router } from "wouter";
import { useBrowserLocation } from "wouter/use-browser-location";
import { useAuth, ViewOnly } from "../auth/auth";
import { Loading } from "../ui/Loading";
import { NotFoundPage } from "../pages/NotFoundPage";
import { t } from "../i18n";
import { SpaceRoute } from "../pages/SpaceRoute";
import { isSitePath } from "./embed-messages";

/** the article's page opens what is opened here (it takes the message only from this frame); alone, this page does */
function openOutside(to: string) {
  if (!isSitePath(to)) return;
  if (window.parent !== window) window.parent.postMessage({ type: "think:open", to }, location.origin);
  else location.assign(to);
}

/** where the frame is, as the board's own page reads it; going anywhere is the article's page going there */
function useEmbedLocation(): [string, (to: string) => void] {
  const [path] = useBrowserLocation();
  return [path, (to) => openOutside(to)];
}

/**
 * `/embed/<id>`: a board embedded in an article (reader/BoardEmbed.tsx), in a frame of the site's own. The board's own
 * page, read-only (pan, zoom, fold). Only the owner reads articles, so only the owner sees one: anyone else gets 找不到
 * 這個白板 and asks the server nothing. Nothing in it navigates the frame: a link opens in the article's page.
 */
export function EmbedBoard({ spaceId }: { spaceId: string }) {
  const { owner, loading } = useAuth();
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.origin !== location.origin) return;
      e.preventDefault();
      openOutside(link.pathname + link.search + link.hash);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  if (loading) return <Loading />;
  if (!owner) return <NotFoundPage message={t("canvas.boardMissing")} />;
  return (
    <ViewOnly>
      <Router hook={useEmbedLocation}>
        <div className="embed-board">
          <SpaceRoute params={{ spaceId }} />
        </div>
      </Router>
    </ViewOnly>
  );
}
