import { useRef, useEffect, useState, type ReactNode } from "react";
import { readSingleKeys, saveSingleKeys } from "../shell/shortcuts";
import { Link, Redirect } from "wouter";
import { useAuth } from "../auth/auth";
import { fontStep, readLook, saveLook, THEMES, type EpubLook, type EpubTheme } from "../books/epub-look";
import { readAgentSize, readArticleSize, saveAgentSize, saveArticleSize } from "../reader/article-look";
import { deviceStorage } from "../ui/device-storage";
import { SiteHeader } from "./SiteHeader";
import { VisitorLanding } from "./VisitorLanding";
import { AiSettings } from "./AiSettings";
import { SpeechSettings } from "./SpeechSettings";
import { Loading } from "../ui/Loading";
import { AccountSection, ConnectionsSection } from "./AccountSection";
import { BackupSection } from "./BackupSection";
import { OfflineSettings } from "./OfflineSettings";
import { TrashSection } from "./TrashSection";
import { ReviewSettingsSection } from "./ReviewSettings";
import { describeSyncLight } from "../shell/sync-light";
import { useSyncState, watchSyncState } from "../shell/sync-state";
import { AccountIcon, BackIcon, ChevronIcon, CloudIcon, MicIcon, PlugIcon, SparkleIcon, TextSizeIcon, TrashIcon } from "../shell/icons";
import { SiteOnlyPart, TrialSettings } from "../trial/TrialPages";
import { usePageSide } from "../shell/side";
import { SideDivider } from "../shell/SideDivider";
import { useSlidingMark } from "../ui/sliding-mark";
import { t } from "../i18n";
import { versionLabel } from "../shell/version";
import { chooseLocale, chosenLocale, LOCALE_NAMES, LOCALES, type Locale } from "../i18n/locale";

/**
 * 設定 (/settings, /settings/<part>), the one place for the owner's settings, 帳號 and 同步與備份 (2026-11-18, Paul's
 * ask: the ribbon's foot keeps only the gear, with the light's dot on it). On a wide screen the parts are a column on
 * the left and the one chosen on the right (帳號 at /settings); on a phone /settings is the list and each part a page
 * of its own, with ‹ 設定 back (styles.css, .settings-shell[data-at]).
 */
export function SettingsPage({ part }: { part?: string }) {
  const { owner, loading } = useAuth();
  if (loading) return <Loading />;
  return owner ? <Settings part={part} /> : <VisitorLanding />;
}

function SizeStepper({ label, size, onSize }: { label: string; size: number; onSize(size: number): void }) {
  return (
    <div className="settings-size" role="group" aria-label={label}>
      <button type="button" aria-label={t("pages.fontSmaller")} onClick={() => onSize(fontStep(size, -1))}>A−</button>
      <span>{size}%</span>
      <button type="button" aria-label={t("pages.fontLarger")} onClick={() => onSize(fontStep(size, 1))}>A+</button>
    </div>
  );
}

/** the parts, in the column's order */
const SETTINGS_PARTS = [
  { key: "account", label: t("pages.catAccount") },
  { key: "backup", label: t("pages.catBackup") },
  { key: "reading", label: t("pages.catReading") },
  { key: "ai", label: "AI" },
  { key: "speech", label: t("pages.catSpeech") },
  { key: "connections", label: t("pages.catConnections") },
  { key: "trash", label: t("pages.catTrash") },
  { key: "trial", label: t("pages.catTrial") },
] as const;
type SettingsPart = (typeof SETTINGS_PARTS)[number]["key"];

/**
 * the trial has every part the site has, and its own 試用資料 (清空重來); 帳號, AI, Podcast 逐字稿 and AI 連線 need the
 * site's server, so they are marked 「正式版」 and say so in place of their settings (2026-12-19)
 */
export const settingsParts = (trial: boolean) => SETTINGS_PARTS.filter((p) => trial || p.key !== "trial");
export const SITE_ONLY_PARTS: readonly string[] = ["account", "ai", "speech", "connections"];
const PARTS = settingsParts(__TRIAL__);
const siteOnly = (key: string) => __TRIAL__ && SITE_ONLY_PARTS.includes(key);
const isPart = (p: string | undefined): p is SettingsPart => PARTS.some((x) => x.key === p);

const PART_NOTES: Record<SettingsPart, string> = {
  account: t("pages.catAccountNote"),
  backup: t("pages.catBackupNote"),
  reading: t("pages.catReadingNote"),
  ai: t("pages.catAiNote"),
  speech: t("pages.catSpeechNote"),
  connections: t("pages.catConnectionsNote"),
  trash: t("pages.catTrashNote"),
  trial: t("pages.catTrialNote"),
};

function Settings({ part }: { part?: string }) {
  const light = describeSyncLight(useSyncState());
  // the parts are the page's side column, as the reading tree and the boards' groups are (2026-12-07, Paul's ask)
  const side = usePageSide();
  useEffect(() => (__TRIAL__ ? undefined : watchSyncState()), []);
  const navBox = useRef<HTMLElement>(null);
  useSlidingMark(navBox, '.settings-nav-item[aria-current="page"]');
  if (part !== undefined && !isPart(part)) return <Redirect to="/settings" replace />;
  // a wide screen shows 帳號 at /settings; a phone only the list (styles.css)
  const shown: SettingsPart = part ?? PARTS.find((p) => !siteOnly(p.key))!.key;
  const host = typeof location === "undefined" ? "" : location.hostname;
  const icons: Record<SettingsPart, ReactNode> = {
    account: <AccountIcon size={18} />, backup: <CloudIcon size={18} />, reading: <TextSizeIcon size={18} />,
    ai: <SparkleIcon size={18} />, speech: <MicIcon size={18} />, connections: <PlugIcon size={18} />,
    trash: <TrashIcon size={18} />, trial: <CloudIcon size={18} />,
  };
  const label = SETTINGS_PARTS.find((p) => p.key === shown)!.label;

  return (
    <div className={`settings-page ${side.className}`}>
      <SiteHeader title={t("nav.settings")} />
      {side.open && <div className="side-backdrop" aria-hidden="true" onClick={side.dismiss} />}
      <main className="page-main settings-shell" data-at={part ? "part" : "index"}>
        <h1 className="settings-title">{t("nav.settings")}</h1>
        <button type="button" className="side-toggle" aria-expanded={side.open} onClick={side.toggle}>{t("pages.settingsCats")}</button>
        <nav ref={navBox} className="settings-nav area-side" aria-label={t("pages.settingsCats")}>
          <div className="settings-who">
            <span className="settings-avatar" aria-hidden="true">{host.slice(0, 1).toUpperCase()}</span>
            <div><b>{host}</b><small className="muted">{__TRIAL__ ? t("pages.trialSite") : t("pages.siteOwner")}</small></div>
          </div>
          <div className="settings-nav-list">
            {PARTS.map((p) => (
              <Link key={p.key} href={`/settings/${p.key}`} className="settings-nav-item" data-part={p.key} onClick={side.close}
                aria-current={p.key === shown ? "page" : undefined}>
                {icons[p.key]}<span>{p.label}</span>
                {__TRIAL__ && siteOnly(p.key) && <span className="badge settings-nav-badge">{t("siteOnly.badge")}</span>}
                {p.key === "backup" && !__TRIAL__ && (
                  <span className={`settings-nav-light ${light.tone}`} data-tone={light.tone} title={light.label}>
                    <span className="sync-dot" aria-hidden="true" /><span className="visually-hidden">, </span><span className="settings-nav-tone">{TONE_WORDS[light.tone]}</span>
                  </span>
                )}
                <ChevronIcon size={16} />
              </Link>
            ))}
          </div>
          <p className="muted settings-foot"><Link href="/licenses">{t("pages.licensesTitle")}</Link> · <Link href="/privacy">{t("pages.privacy")}</Link></p>
          <p className="muted settings-foot settings-version" data-version={__VERSION__}>{t("pages.version", { version: versionLabel(__VERSION__) })}</p>
        </nav>
        <SideDivider label={t("pages.resizeSettingsCats")} />
        <section className="settings-pane" aria-labelledby="settings-part" data-part={shown}>
          <Link href="/settings" className="settings-back"><BackIcon size={18} />{t("nav.settings")}</Link>
          <h2 id="settings-part" className="settings-part-title">{label}</h2>
          <p className="muted settings-part-note">{PART_NOTES[shown]}</p>
          {__TRIAL__ && siteOnly(shown) && <SiteOnlyPart note={label} />}
          {shown === "account" && !__TRIAL__ && <AccountSection />}
          {shown === "backup" && <BackupSection />}
          {shown === "reading" && <ReadingSection />}
          {shown === "ai" && !__TRIAL__ && <section className="settings-section" aria-label="AI"><AiSettings /></section>}
          {shown === "speech" && !__TRIAL__ && <section className="settings-section" aria-label={t("pages.catSpeech")}><SpeechSettings /></section>}
          {shown === "connections" && !__TRIAL__ && <ConnectionsSection />}
          {shown === "trash" && <TrashSection />}
          {__TRIAL__ && shown === "trial" && <TrialSettings />}
        </section>
      </main>
    </div>
  );
}

const TONE_WORDS = { ok: t("pages.lightOk"), busy: t("pages.lightLoading"), warn: t("pages.lightWarn"), error: t("pages.lightBad") } as const;

function ReadingSection() {
  const [articleSize, setArticleSize] = useState(() => readArticleSize(deviceStorage()));
  const [look, setLook] = useState<EpubLook>(() => readLook(deviceStorage()));
  const [agentSize, setAgentSize] = useState(() => readAgentSize(deviceStorage()));
  const [singleKeys, setSingleKeys] = useState(() => readSingleKeys(deviceStorage()));
  const changeAgentSize = (size: number) => {
    setAgentSize(size);
    saveAgentSize(deviceStorage(), size);
  };
  const changeArticleSize = (size: number) => {
    setArticleSize(size);
    saveArticleSize(deviceStorage(), size);
  };
  const changeLook = (next: EpubLook) => {
    setLook(next);
    saveLook(deviceStorage(), next);
  };
  return (
    <>
      {!__TRIAL__ && <ReviewSettingsSection />}
      <section className="settings-section">
        <h2>{t("pages.language")}</h2>
        <div className="settings-row">
          <div className="settings-note muted">{t("pages.languageNote")}</div>
          <select aria-label={t("pages.language")} value={chosenLocale() ?? ""}
            onChange={(e) => chooseLocale((e.target.value || null) as Locale | null)}>
            <option value="">{t("pages.languageAuto")}</option>
            {LOCALES.map((l) => <option key={l} value={l} lang={l}>{LOCALE_NAMES[l]}</option>)}
          </select>
        </div>
      </section>

      {!__TRIAL__ && <OfflineSettings />}

      <section className="settings-section">
        <h2>{t("pages.shortcutsHead")}</h2>
        <label className="settings-row">
          <div>
            <div className="settings-label">{t("pages.singleKeys")}</div>
            <div className="settings-note muted">{t("pages.singleKeysNote")}</div>
          </div>
          <input type="checkbox" checked={singleKeys}
            onChange={(e) => { setSingleKeys(e.target.checked); saveSingleKeys(deviceStorage(), e.target.checked); }} />
        </label>
      </section>

      <section className="settings-section">
        <h2>{t("pages.articlesHead")}</h2>
        <div className="settings-row">
          <div>
            <div className="settings-label">{t("pages.articleSize")}</div>
            <div className="settings-note muted">{t("pages.articleSizeNote")}</div>
          </div>
          <SizeStepper label={t("pages.articleSize")} size={articleSize} onSize={changeArticleSize} />
        </div>
        <p className="settings-sample" style={{ fontSize: `${(16 * articleSize) / 100}px` }}>{t("pages.articlePreview")}</p>
      </section>

      {!__TRIAL__ && <section className="settings-section">
        <h2>{t("pages.agentChat")}</h2>
        <div className="settings-row">
          <div>
            <div className="settings-label">{t("pages.agentSize")}</div>
            <div className="settings-note muted">{t("pages.agentSizeNote")}</div>
          </div>
          <SizeStepper label={t("pages.agentSize")} size={agentSize} onSize={changeAgentSize} />
        </div>
        <p className="settings-sample" style={{ fontSize: `${(13 * agentSize) / 100}px` }}>{t("pages.agentPreview")}</p>
      </section>}

      <section className="settings-section">
        <h2>{t("pages.ebooks")}</h2>
        <div className="settings-row">
          <div>
            <div className="settings-label">{t("pages.ebookSize")}</div>
            <div className="settings-note muted">{t("pages.ebookSizeNote")}</div>
          </div>
          <SizeStepper label={t("pages.ebookSize")} size={look.fontSize} onSize={(fontSize) => changeLook({ ...look, fontSize })} />
        </div>
        <div className="settings-row">
          <div className="settings-label">{t("pages.ebookTheme")}</div>
          <div className="book-look-themes settings-themes" role="group" aria-label={t("pages.ebookTheme")}>
            {(Object.keys(THEMES) as EpubTheme[]).map((theme) => (
              <button key={theme} type="button" className={`book-look-theme ${theme}`} aria-pressed={look.theme === theme}
                style={{ background: THEMES[theme].background, color: THEMES[theme].color ?? "#1f1f1f" }}
                onClick={() => changeLook({ ...look, theme })}>{THEMES[theme].label}</button>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
