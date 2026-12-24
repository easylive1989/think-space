import { zhHant, type MessageKey, type Messages } from "./zh-Hant";
import { locale } from "./locale";

export type { MessageKey } from "./zh-Hant";

/** the `{name}`s written in a message */
type Params<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? P | Params<Rest> : never;
/** a message with nothing to fill: one whose key may be kept in a variable and said with t(key) */
export type PlainKey = { [K in MessageKey]: Params<(typeof zhHant)[K]> extends never ? K : never }[MessageKey];
type Values<K extends MessageKey> = { readonly [P in Params<(typeof zhHant)[K]>]: string | number };

/**
 * The page's messages, in its language. English is its own chunk, loaded only for a page in English: this module waits
 * for it (top-level await), and so does every module that says anything, so a message worked out when a module loads
 * is in the page's language too.
 */
// a chunk that cannot load (the network, or a deploy since the page came) leaves the page in Chinese, not blank
const messages: Messages = locale() === "en" ? await import("./en").then((m) => m.en, () => zhHant) : zhHant;

/** only English writes `{n|one|other}` (Chinese has one form) */
const plural = new Intl.PluralRules("en");

/**
 * fills each `{name}` with its value, and each `{name|one|other}` (English's "{n} {n|book|books}") with the form for
 * that number; one with no value stays as written
 */
export function fill(text: string, values: Readonly<Record<string, string | number>>): string {
  return text.replace(/\{(\w+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (all, name: string, one?: string, other?: string) => {
    if (!(name in values)) return all;
    if (one === undefined) return String(values[name]);
    return plural.select(Number(values[name])) === "one" ? one : other!;
  });
}

/** the site's words for a key, in the page's language: `t("time.minutesAgo", { n: 3 })` */
export function t<K extends MessageKey>(
  key: K,
  ...values: Params<(typeof zhHant)[K]> extends never ? [] : [Values<K>]
): string {
  const text = messages[key];
  return values[0] ? fill(text, values[0]) : text;
}
