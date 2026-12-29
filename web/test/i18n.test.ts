import { describe, it, expect, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fill, t } from "../src/i18n";
import { pickLocale, htmlLang, excalidrawLang, intlTag, setLocaleFrom } from "../src/i18n/locale";
import { formatTime, compareNames } from "../src/i18n/format";
import { zhHant, type MessageKey } from "../src/i18n/zh-Hant";
import { en } from "../src/i18n/en";

// docs/superpowers/specs/2026-11-27-i18n-design.md
describe("t", () => {
  it("gives the string of the key", () => {
    expect(t("nav.inbox")).toBe("收件匣");
  });

  it("fills in the parameters, as many times as they are written", () => {
    expect(t("time.minutesAgo", { n: 10 })).toBe("10 分鐘前");
    expect(fill("{a} 和 {b}，又是 {a}", { a: "甲", b: 2 })).toBe("甲 和 2，又是 甲");
  });

  it("leaves a placeholder it was not given, so a missing value shows rather than vanishes", () => {
    expect(fill("{a} 和 {b}", { a: "甲" })).toBe("甲 和 {b}");
  });

  it("checks the key and its parameters when the site is typechecked", () => {
    // @ts-expect-error no such key
    t("nav.nope");
    // @ts-expect-error time.minutesAgo needs n
    t("time.minutesAgo");
    // @ts-expect-error time.minutesAgo has no m
    t("time.minutesAgo", { m: 1 });
    // @ts-expect-error nav.inbox has no parameters
    t("nav.inbox", { n: 1 });
    expect(t("nav.inbox")).toBe("收件匣");
  });

  it("has no message left behind that nothing shows", () => {
    const code = (dir: string): string => readdirSync(dir, { withFileTypes: true }).map((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return e.name === "node_modules" ? "" : code(path);
      return /\.tsx?$/.test(e.name) && !/i18n[\\/](zh-Hant|en)\.ts$/.test(path) ? readFileSync(path, "utf8") : "";
    }).join("\n");
    const used = new Set([join(import.meta.dirname, "../src"), join(import.meta.dirname, "../../trial/src")].flatMap((dir) => code(dir).match(/["'`][\w.-]+["'`]/g) ?? []).map((k) => k.slice(1, -1)));
    expect(Object.keys(zhHant).filter((key) => !used.has(key))).toEqual([]);
  });

  it("every message is a string with no stray braces", () => {
    for (const [key, text] of Object.entries(zhHant)) {
      expect(typeof text, key).toBe("string");
      expect(text.replace(/\{\w+(\|[^{}|]*\|[^{}|]*)?\}/g, ""), key).not.toMatch(/[{}]/);
    }
  });
});

describe("pickLocale", () => {
  const two = ["zh-Hant", "en"] as const;

  it("takes the one chosen on this device first", () => {
    expect(pickLocale("en", ["zh-TW"], two)).toBe("en");
  });

  it("ignores a chosen one the site does not have", () => {
    expect(pickLocale("fr", ["en-US"], two)).toBe("en");
  });

  it("goes down the browser's languages, matching the script or the region", () => {
    expect(pickLocale(null, ["fr", "zh-TW"], two)).toBe("zh-Hant");
    expect(pickLocale(null, ["zh-HK"], two)).toBe("zh-Hant");
    expect(pickLocale(null, ["zh-Hant-TW"], two)).toBe("zh-Hant");
    expect(pickLocale(null, ["en-GB", "zh-TW"], two)).toBe("en");
  });

  it("does not take simplified Chinese for traditional", () => {
    expect(pickLocale(null, ["zh-CN", "en"], two)).toBe("en");
    expect(pickLocale(null, ["zh-Hans"], two)).toBe("zh-Hant");
  });

  it("falls back to traditional Chinese", () => {
    expect(pickLocale(null, [], two)).toBe("zh-Hant");
    expect(pickLocale(null, ["ja"], two)).toBe("zh-Hant");
  });

  it("the site has traditional Chinese and English", () => {
    expect(pickLocale("en", ["zh-TW"])).toBe("en");
    expect(pickLocale(null, ["en-US"])).toBe("en");
    expect(pickLocale(null, ["zh-TW", "en"])).toBe("zh-Hant");
    expect(pickLocale("en", ["en-US"], ["zh-Hant"])).toBe("zh-Hant");
  });
});

describe("the locale's names elsewhere", () => {
  afterEach(() => setLocaleFrom(null, []));

  it("names traditional Chinese the way the page, Intl and Excalidraw did before", () => {
    expect(htmlLang()).toBe("zh-Hant");
    expect(intlTag()).toBe("zh-TW");
    expect(excalidrawLang()).toBe("zh-TW");
  });
});

describe("format", () => {
  it("formats a time as zh-TW did", () => {
    const at = Date.UTC(2026, 10, 27, 4, 5);
    const opts = { dateStyle: "short", timeStyle: "short" } as const;
    expect(formatTime(at, opts)).toBe(new Date(at).toLocaleString("zh-TW", opts));
  });

  it("sorts names by stroke, as the tree and the shelves did", () => {
    const names = ["白板", "一", "收件匣", "乙", "Beta", "alpha", "10", "2"];
    const old = [...names].sort((a, b) => a.localeCompare(b, "zh-Hant"));
    expect([...names].sort(compareNames)).toEqual(old);
  });
});

describe("the English messages", () => {
  const params = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

  it("fill in the same parameters as the Chinese ones", () => {
    for (const key of Object.keys(zhHant) as MessageKey[]) expect(params(en[key]), key).toEqual(params(zhHant[key]));
  });

  it("have no Chinese and no stray braces", () => {
    for (const [key, text] of Object.entries(en)) {
      expect(text, key).not.toMatch(/[\u3400-\u9fff\u3000-\u303f\uff01-\uff5e]/u);
      expect(text.replace(/\{\w+(\|[^{}|]*\|[^{}|]*)?\}/g, ""), key).not.toMatch(/[{}]/);
    }
  });

  it("say a count in its form: one book, two books", () => {
    expect(fill("{n} {n|book|books}", { n: 1 })).toBe("1 book");
    expect(fill("{n} {n|book|books}", { n: 2 })).toBe("2 books");
    expect(fill("{n} {n|book|books}", { n: 0 })).toBe("0 books");
    for (const [key, text] of Object.entries(en)) {
      const counts = [...text.matchAll(/\{(\w+)\|/g)].map((m) => m[1]);
      for (const name of counts) expect(params(text), `${key}: {${name}|…} without {${name}}`).toContain(name);
    }
  });

  it("have every key and no other", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhHant).sort());
  });
});
