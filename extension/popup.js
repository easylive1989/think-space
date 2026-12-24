import { grabPage } from "./clip.js";
import { sendClip, serverOrigin } from "./api.js";

const $ = (id) => document.getElementById(id);

const svg = (body, width = 2.2) =>
  `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
  ok: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 2.6),
  saved: svg('<path d="M6 4h12v16l-6-4-6 4z"/>'),
  pick: svg('<path d="M4 7h16M4 12h10M4 17h7"/>'),
  wait: svg('<path d="M12 3a9 9 0 1 0 9 9"/>', 2.4),
  login: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  setup: svg('<path d="M12 7v6M12 17h.01"/>'),
  bad: svg('<path d="M12 7v6M12 17h.01"/>', 2.4),
};
const TONE = { ok: "ok", saved: "info", pick: "info", wait: "wait", login: "warn", setup: "warn", bad: "bad" };

/** the label at the top: what happened, colored by how it went */
function say(text, kind = "wait") {
  $("status").className = `chip ${TONE[kind]}`;
  $("status").querySelector(".chip-icon").innerHTML = ICONS[kind];
  $("status-text").textContent = text;
}
/** the page being saved: its title and site, or nothing */
function showDoc(title, url) {
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* not a web page */ }
  $("doc-title").textContent = title || url || "";
  $("doc-host").textContent = host;
  $("doc").hidden = !(title || host);
}
function message(text) {
  $("message").textContent = text ?? "";
  $("message").hidden = !text;
}
function action(url, text, primary) {
  $("open").href = url;
  $("open").textContent = text;
  $("open").className = primary ? "button primary" : "button";
  $("result").hidden = false;
}

async function save(server, page, selection) {
  $("choice").hidden = true;
  // without the site's permission Chrome blocks the request (no CORS, no login cookie): it only shows as "can't reach"
  if (!(await chrome.permissions.contains({ origins: [`${server}/*`] }))) {
    say("還沒有權限", "login");
    message(`擴充功能還不能連到 ${server}。到選項按「儲存」，允許這個網站，再按一次擴充功能。`);
    return action(chrome.runtime.getURL("options.html"), "打開選項", true);
  }
  say("正在存…", "wait");
  const r = await sendClip(server, page, { selection });
  if (r.kind === "saved") {
    say("已存到收件匣", "ok");
    showDoc(r.title || page.title, page.url);
    action(r.articleUrl, "打開文章", true);
  } else if (r.kind === "existing") {
    say("已經存過了", "saved");
    showDoc(r.title || page.title, page.url);
    action(r.articleUrl, "打開存過的文章", false);
  } else if (r.kind === "login") {
    say("還沒登入", "login");
    $("doc").hidden = true;
    message("請先登入 Think Space，登入後再按一次擴充功能。");
    action(r.loginUrl, "登入", true);
  } else {
    say("存不起來", "bad");
    message(r.message);
  }
}

async function main() {
  const server = serverOrigin((await chrome.storage.sync.get("server")).server);
  if (!server) {
    say("還沒設定網站", "setup");
    message("先到選項填你的 Think Space 網址，再按一次擴充功能。");
    return action(chrome.runtime.getURL("options.html"), "打開選項", true);
  }
  // ?tab=<id>: the e2e scenario opens the popup in a tab of its own, so it names the tab to clip
  const named = Number(new URLSearchParams(location.search).get("tab"));
  const tabId = named || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  say("正在讀取這一頁…", "wait");
  let page;
  try {
    const [found] = await chrome.scripting.executeScript({ target: { tabId }, func: grabPage });
    page = found?.result;
  } catch { /* chrome:// pages, the Web Store, the PDF viewer */ }
  if (!page) {
    say("不能剪輯", "bad");
    return message("這個頁面不能剪輯。");
  }
  showDoc(page.title, page.url);
  if (!page.selection) return save(server, page, false);
  say("有選取的文字", "pick");
  $("choice").hidden = false;
  $("save-selection").onclick = () => save(server, page, true);
  $("save-page").onclick = () => save(server, page, false);
  $("save-selection").focus();
}

void main();
