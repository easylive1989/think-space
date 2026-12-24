import { Link } from "wouter";
import { Brand } from "./SiteHeader";
import { t } from "../i18n";

export function NotFoundPage({ message = t("pages.pageMissing") }: { message?: string }) {
  return (
    <main className="center-page">
      <div className="center-card">
        <Brand />
        <h1>{message}</h1>
        <p className="muted">{t("pages.pageMissingNote")}</p>
        <p><Link href="/" className="button-link sm">{t("pages.backHome")}</Link></p>
      </div>
    </main>
  );
}
