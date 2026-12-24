/**
 * Which language the site's own words are in (docs/superpowers/specs/2026-11-27-i18n-design.md): the one chosen on
 * this device, else the first of the browser's languages the site has, else traditional Chinese. It is picked once
 * per page; changing it reloads the page, so nothing has to redraw.
 */
export const LOCALES = ["zh-Hant", "en"] as const;
export type Locale = (typeof LOCALES)[number];
const DEFAULT_LOCALE = "zh-Hant";
/** localStorage: the language chosen on this device */
const LOCALE_KEY = "think.locale";

/** BCP 47 tags that are traditional Chinese: the script, or a region that writes it */
const TRADITIONAL = /^zh(-hant\b|-(tw|hk|mo)\b)/i;

/** the site's language for a BCP 47 tag, or null when it has none for it */
function match(tag: string, supported: readonly string[]): string | null {
  const lower = tag.toLowerCase();
  const exact = supported.find((s) => s.toLowerCase() === lower);
  if (exact) return exact;
  if (lower.startsWith("zh")) return TRADITIONAL.test(tag) && supported.includes("zh-Hant") ? "zh-Hant" : null;
  const base = lower.split("-")[0];
  return supported.find((s) => s.toLowerCase() === base) ?? null;
}

export function pickLocale(
  chosen: string | null,
  wanted: readonly string[],
  supported: readonly string[] = LOCALES,
): Locale {
  for (const tag of chosen ? [chosen, ...wanted] : wanted) {
    const hit = match(tag, supported);
    if (hit) return hit as Locale;
  }
  return DEFAULT_LOCALE;
}

let current: Locale | undefined;

/** what this device chose and what the browser asks for; neither may be readable (a private window, a test) */
function fromBrowser(): Locale {
  let chosen: string | null = null;
  try { chosen = globalThis.localStorage?.getItem(LOCALE_KEY) ?? null; } catch { /* storage blocked */ }
  const wanted = typeof navigator === "undefined" ? [] : navigator.languages ?? [navigator.language];
  return pickLocale(chosen, wanted);
}

/**
 * The language of this page: picked the first time it is asked, which is before anything is drawn, so a message
 * worked out when a module loads is in it too.
 */
export const locale = (): Locale => (current ??= fromBrowser());

/** picks this page's language from what is given (tests) */
export function setLocaleFrom(chosen: string | null, wanted: readonly string[]): Locale {
  current = pickLocale(chosen, wanted);
  return current;
}

const NAMES: Record<Locale, { html: string; intl: string; excalidraw: string }> = {
  // zh-TW is what the dates, sorting and the white board used before there was a choice
  "zh-Hant": { html: "zh-Hant", intl: "zh-TW", excalidraw: "zh-TW" },
  en: { html: "en", intl: "en", excalidraw: "en" },
};

/** `<html lang>` */
export const htmlLang = () => NAMES[locale()].html;
/** the tag Intl formats and sorts with */
export const intlTag = () => NAMES[locale()].intl;
/** Excalidraw's `langCode` */
export const excalidrawLang = () => NAMES[locale()].excalidraw;

/** each language's name, in itself: someone who cannot read the page's language still finds theirs */
export const LOCALE_NAMES: Record<Locale, string> = { "zh-Hant": "繁體中文", en: "English" };

/** the language chosen on this device, or null when the browser's is followed */
export function chosenLocale(): Locale | null {
  try {
    const chosen = globalThis.localStorage?.getItem(LOCALE_KEY) ?? null;
    return (LOCALES as readonly string[]).includes(chosen ?? "") ? (chosen as Locale) : null;
  } catch {
    return null;
  }
}

/** chooses this device's language (null: follow the browser) and reloads the page, which picks it once */
export function chooseLocale(choice: Locale | null, reload = () => window.location.reload()): void {
  try {
    if (choice) localStorage.setItem(LOCALE_KEY, choice);
    else localStorage.removeItem(LOCALE_KEY);
  } catch { /* storage blocked: the browser's language stays */ }
  reload();
}
