import { Link } from "wouter";
import { Logo } from "./Logo";
import { t } from "../i18n";

/**
 * What a visitor finds anywhere: nothing is public, so no list, no board, no article, and nothing asked of the
 * server. Signing in is for the owner.
 */
export function VisitorLanding() {
  return (
    <main className="visitor-landing">
      <Logo size={56} />
      <h1>Think Space</h1>
      <p className="muted">{t("pages.visitorNote")}</p>
      <Link href="/login" className="visitor-login">{t("ui.login")}</Link>
      <Link href="/privacy" className="muted visitor-privacy">{t("pages.privacy")}</Link>
    </main>
  );
}
