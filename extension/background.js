import { grabPage } from "./clip.js";
import { serverOrigin, videoAddress } from "./api.js";

const BRIDGE = "think-space-bridge";
/** a video tab that has not loaded by then is given up on */
const LOAD_MS = 30_000;
/** how often the tab is asked whether it has loaded, in case its "complete" event never comes */
const POLL_MS = 500;

/** the site the options name, or undefined until they name one */
const server = async () => serverOrigin((await chrome.storage.sync.get("server")).server);

/** bridge.js on the site the options name (and no other): the site's way to ask for a video */
async function placeBridge() {
  await chrome.scripting.unregisterContentScripts({ ids: [BRIDGE] }).catch(() => {});
  const site = await server();
  if (!site) return;
  await chrome.scripting.registerContentScripts([{
    id: BRIDGE, matches: [`${site}/*`], js: ["bridge.js"], runAt: "document_start", persistAcrossSessions: true,
  }]).catch(() => { /* no permission for that site yet: the options ask for it */ });
}
// one at a time: the options give the permission and the setting together, and the last one read must win
let placing = Promise.resolve();
const registerBridge = () => { placing = placing.then(placeBridge).catch(() => {}); };
chrome.runtime.onInstalled.addListener(registerBridge);
chrome.runtime.onStartup.addListener(registerBridge);
chrome.storage.onChanged.addListener((changes) => { if (changes.server) registerBridge(); });
// the permission for the site already saved, given again
chrome.permissions.onAdded.addListener(registerBridge);

chrome.runtime.onMessage.addListener((ask, sender, reply) => {
  if (ask?.type !== "grab" || sender.id !== chrome.runtime.id || !sender.tab) return false;
  answer(ask.url, sender.url).then(reply, () => reply({ error: "failed" }));
  return true;
});

/** { page } or { error }: the video opened in a tab of its own, clipped as the popup clips, the tab closed again */
async function answer(url, from) {
  let origin;
  try { origin = new URL(from).origin; } catch { return { error: "not_allowed" }; }
  if (origin !== await server()) return { error: "not_allowed" };
  const video = videoAddress(url);
  if (!video) return { error: "not_video" };
  const tab = await chrome.tabs.create({ url: video, active: false });
  try {
    await chrome.tabs.update(tab.id, { muted: true }).catch(() => {});
    await loaded(tab.id);
    const [found] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: grabPage });
    return found?.result ? { page: found.result } : { error: "failed" };
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

/**
 * resolves once the tab has loaded its page. onUpdated alone is not enough: Chrome sometimes never tells a listener
 * the tab's "complete" (seen in e2e: the tab sat complete for 30 seconds without one), so the tab is also asked
 * every so often.
 */
function loaded(tabId) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(poll);
      chrome.tabs.onUpdated.removeListener(watch);
      chrome.tabs.onRemoved.removeListener(gone);
      ok ? resolve() : reject(new Error("not loaded"));
    };
    const ready = (tab) => tab.status === "complete" && !!tab.url && tab.url !== "about:blank";
    const ask = () => chrome.tabs.get(tabId).then((t) => { if (ready(t)) finish(true); }, () => finish(false));
    const watch = (id, change, tab) => { if (id === tabId && change.status === "complete" && tab.url !== "about:blank") finish(true); };
    const gone = (id) => { if (id === tabId) finish(false); };
    const timer = setTimeout(() => finish(false), LOAD_MS);
    const poll = setInterval(ask, POLL_MS);
    chrome.tabs.onUpdated.addListener(watch);
    chrome.tabs.onRemoved.addListener(gone);
    void ask();
  });
}
