import { useEffect } from "react";
import { Link } from "wouter";
import { refreshProposals, useProposals } from "../shell/proposals";
import { SiteHeader } from "./SiteHeader";
import { PageHead } from "../ui/PageHead";
import { Loading } from "../ui/Loading";
import { TimeAgo } from "../ui/TimeAgo";
import { spaceKindName } from "../i18n/names";
import { t } from "../i18n";

/**
 * 提議 (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 8): every change that waits for the owner's yes,
 * whoever proposed it (AI 生成, the Claude connector, the CLI), the newest first. A row leads to its article or board,
 * where it is looked at and decided; nothing is decided here.
 */
export function ProposalsPage() {
  const waiting = useProposals();
  useEffect(refreshProposals, []);
  return (
    <>
      <SiteHeader title={t("nav.proposals")} />
      <main className="page-main proposals-page">
        <PageHead title={t("proposals.title")} count={waiting?.length ? waiting.length : undefined} />
        {!waiting ? <Loading /> : waiting.length === 0 ? (
          <div className="empty-state">
            <p>{t("proposals.none")}</p>
            <p>{t("proposals.noneHint")}</p>
          </div>
        ) : (
          <ul className="proposal-rows">
            {waiting.map((p) => (
              <li key={p.id}>
                <Link href={p.scope === "article" ? `/read/${p.scopeId}` : `/s/${p.scopeId}`} className="proposal-row">
                  <span className="proposal-row-title">{p.title || t("proposals.untitled")}</span>
                  <span className="proposal-row-what">
                    {t("proposals.proposedN", { who: p.source ?? t("proposals.ai"), n: p.places })}
                    {" · "}{p.scope === "article" ? t("proposals.article") : spaceKindName(p.boardKind ?? "free")}
                    {" · "}<TimeAgo at={p.updatedAt} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
