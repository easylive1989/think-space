/** The Referrer-Policy of every page: other sites are told nothing, except the host of a podcast playing (ArticleAudio) */
export const REFERRER_POLICY = "same-origin";

/**
 * The Content-Security-Policy of every page (the production server and `vite preview`, which the e2e scenarios use).
 * Only the site's own scripts run: an EPUB is shown in same-origin iframes whose sandbox has to allow scripts (a
 * WebKit bug), so this is what keeps a book's script from acting as the owner; the iframes, being blob: documents,
 * inherit it. wasm-unsafe-eval lets pdf.js's image decoders and Excalidraw's font tools compile WebAssembly; it does
 * not allow eval. Styles, images, frames and connections are not restricted (cards, embeds and YouTube need them).
 * frame-ancestors keeps other sites from framing this one (clickjacking); form-action keeps a form smuggled into a
 * page from sending anything elsewhere. Not sent by the dev server, whose React refresh needs an inline script.
 */
export const CONTENT_SECURITY_POLICY =
  "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'";

/**
 * 互動頁 (2026-11-21): sent with every /api/pages/<id>. `sandbox allow-scripts` without allow-same-origin makes the
 * page an opaque origin even when opened on its own, so its scripts run but never see the site's cookies, storage or
 * API; Paul chose that they reach no network either: only what the page carries inline, data: and blob:. No forms, no
 * popups, no top navigation; only the site itself may frame it.
 */
export const HTML_PAGE_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:",
  "style-src 'unsafe-inline' data: blob:",
  "img-src data: blob:",
  "font-src data: blob:",
  "media-src data: blob:",
  "connect-src data: blob:",
  // WebRTC is not connect-src's: blocked where a browser knows this directive (Chrome does not yet; see docs/backlog.md)
  "webrtc 'block'",
  "worker-src data: blob:",
  "frame-src data: blob:",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");
