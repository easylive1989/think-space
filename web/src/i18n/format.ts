import { intlTag } from "./locale";

/** formatters are slow to make: one per language and options */
const formatters = new Map<string, Intl.DateTimeFormat>();

/** a time in the page's language, as `toLocaleString` would write it */
export function formatTime(at: number | Date, options: Intl.DateTimeFormatOptions): string {
  const key = `${intlTag()} ${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) formatters.set(key, (f = new Intl.DateTimeFormat(intlTag(), options)));
  return f.format(at);
}

let collator: { tag: string; c: Intl.Collator } | undefined;

/** compares names the way the page's language sorts them (stroke order for traditional Chinese) */
export function compareNames(a: string, b: string): number {
  if (collator?.tag !== intlTag()) collator = { tag: intlTag(), c: new Intl.Collator(intlTag()) };
  return collator.c.compare(a, b);
}

/** a whole number with its thousands apart, as the page's language writes it */
export const formatCount = (n: number): string => n.toLocaleString(intlTag());
