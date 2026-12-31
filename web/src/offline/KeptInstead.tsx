import { useEffect, useState, type ReactNode } from "react";
import { OfflineArticle } from "./OfflineArticle";
import { keptArticle, readOffline, type KeptWhole } from "./shelf";
import { useServerBack } from "./use-server-back";

/**
 * In place of an article that could not be read from the server: this device's copy of it, where it has one, else what
 * is inside. `page` draws the page around it, where the caller has none.
 */
export function KeptInstead({ id, offline, onBack, page = (kept) => kept, children }: {
  id: string;
  /** the server was out of reach (another failure is said as it is) */
  offline: boolean;
  /** reads it from the server again */
  onBack(): void;
  page?(kept: ReactNode): ReactNode;
  children: ReactNode;
}) {
  // null: not known yet; undefined: none
  const [kept, setKept] = useState<KeptWhole | null | undefined>(offline ? null : undefined);
  useEffect(() => {
    if (!offline) return;
    let live = true;
    void keptArticle(id).then((a) => { if (live) setKept(a); if (a) void readOffline(id); });
    return () => { live = false; };
  }, [id, offline]);
  if (kept === null) return null;
  return kept ? page(<Kept article={kept} onBack={onBack} onNobody={() => { setKept(undefined); onBack(); }} />) : children;
}

function Kept({ article, onBack, onNobody }: { article: KeptWhole; onBack(): void; /** signed out meanwhile */ onNobody(): void }) {
  const [back, setBack] = useState(false);
  useServerBack((owner) => (owner ? setBack(true) : onNobody()));
  return <OfflineArticle article={article} onLatest={back ? onBack : undefined} />;
}
