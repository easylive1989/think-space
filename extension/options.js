import { serverOrigin } from "./api.js";

const input = document.getElementById("server");
const status = document.getElementById("status");
const note = (text, tone = "") => { status.textContent = text; status.className = `note ${tone}`; };
const { server = "" } = await chrome.storage.sync.get("server");
input.value = server;
const saved = serverOrigin(server);
if (saved && !(await chrome.permissions.contains({ origins: [`${saved}/*`] }))) {
  note("擴充功能還不能連到這個網站：按「儲存」允許它。", "bad");
}

document.getElementById("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const origin = serverOrigin(input.value);
  if (!origin) { note("網址要是 http 或 https。", "bad"); return; }
  // the login cookie only goes with requests to a site the extension may reach
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) { note("沒有拿到這個網站的權限，沒有儲存。", "bad"); return; }
  await chrome.storage.sync.set({ server: origin });
  input.value = origin;
  note("已儲存。", "ok");
});
