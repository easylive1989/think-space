import packages from "virtual:licenses";
import { Brand } from "./SiteHeader";
import { FONT_LICENSES } from "./font-licenses";
import { t } from "../i18n";

/**
 * 開放原始碼授權: the packages the site is built from, each with the notice its license asks to be kept wherever the
 * code goes (MIT, BSD, Apache…), and the canvas's fonts. A page of its own for anyone, like the privacy policy,
 * which links to it; asks the server nothing. The packages are collected as the site is built (vite-licenses.ts).
 */
export function LicensesPage() {
  return (
    <main className="privacy-page licenses-page">
      <Brand />
      <h1>{t("pages.licensesTitle")}</h1>
      <p>{t("pages.licensesIntro")}</p>

      <h2 id="license-fonts">{t("pages.fonts")}</h2>
      <p>{t("pages.fontsNote")}</p>
      <ul aria-labelledby="license-fonts">
        {FONT_LICENSES.map((font) => (
          <li key={font.name}>{t("pages.fontLine", { name: font.name, license: font.license })}<span className="muted">{font.holder}</span></li>
        ))}
      </ul>

      <h2>{t("pages.packagesN", { n: packages.length })}</h2>
      <ul className="license-list">
        {packages.map((p) => (
          <li key={`${p.name}@${p.version}`}>
            <details>
              <summary><span className="license-name">{p.name}</span> <span className="muted">{p.version} · {p.license}</span></summary>
              {p.text ? <pre>{p.text}</pre> : <p className="muted">{t("pages.noLicenseFile")}</p>}
            </details>
          </li>
        ))}
      </ul>
    </main>
  );
}
