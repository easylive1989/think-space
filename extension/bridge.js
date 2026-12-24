// Runs on Think Space's own pages (background.js registers it for the site named in the options): the site's way to
// the extension. A content script, so not a module: nothing imported.
//
// The site sees the extension by <html data-think-clipper="<version>">, then asks with
//   window.postMessage({ to: "think-clipper", type: "grab", id, url }, location.origin)
// and is answered with { from: "think-clipper", id, page } (what grabPage gives) or { from: "think-clipper", id, error }.
// Only YouTube videos are opened (background.js): the inbox saves them as the clipper would, transcript and all.
document.documentElement.dataset.thinkClipper = chrome.runtime.getManifest().version;

window.addEventListener("message", (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const ask = e.data;
  if (!ask || ask.to !== "think-clipper" || ask.type !== "grab" || typeof ask.id !== "string") return;
  const reply = (answer) => window.postMessage({ from: "think-clipper", id: ask.id, ...answer }, location.origin);
  try {
    chrome.runtime.sendMessage({ type: "grab", url: ask.url }).then(
      (answer) => reply(answer && (answer.page || answer.error) ? answer : { error: "failed" }),
      () => reply({ error: "unreachable" }),
    );
  } catch {
    // the extension was reloaded or removed since this page opened
    reply({ error: "unreachable" });
  }
});
