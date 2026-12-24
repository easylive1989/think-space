/**
 * The packages the trial's Service Worker carries into the visitor's browser (esbuild's bundle of sw.ts), credited
 * on the trial's 開放原始碼授權 page (web/vite.config.ts) along with the page's own. A test checks it against the
 * bundle, so a package that comes in is never left uncredited.
 */
export const TRIAL_WORKER_PACKAGES: readonly string[] = ["@sqlite.org/sqlite-wasm", "fractional-indexing", "hono", "opencc-js", "zod"];
