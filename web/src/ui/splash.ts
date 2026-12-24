// The launch screen in index.html (#splash): the logo on white, painted before any script, so opening the site
// (above all from the home screen) is never a blank white page. It goes once the app knows who is looking and
// draws a real page; it never takes a click (pointer-events: none), and fades by itself after 10s if this never runs.

/** fades the launch screen out and removes it; a second call does nothing */
export function hideSplash(doc: Document = document) {
  const splash = doc.getElementById("splash");
  if (!splash || splash.classList.contains("gone")) return;
  splash.classList.add("gone");
  setTimeout(() => splash.remove(), 200);
}
