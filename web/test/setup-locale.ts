// jsdom's browser asks for English: the components' tests read the site's main language, traditional Chinese
// (i18n/locale.ts reads this before any message is looked up; test/i18n*.test.ts set their own)
if (typeof localStorage !== "undefined") localStorage.setItem("think.locale", "zh-Hant");
