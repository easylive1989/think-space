// Two changes to Excalidraw 0.18.1, both for cards and embeds (iframe-like elements); the second is with its patch below.
// Excalidraw 0.18.1 draws a link icon (↗) at the top right of every element with a link. Our cards
// (thinkspace://card/<id>) and embeds are iframe-like elements with links, so each showed one; this takes it off
// them: no icon, no click area behind it, no pointer cursor or tooltip (a visitor's whole card counted as the link).
// Runs on install (web's postinstall), in the dev build (Vite's dev server) and the prod build (vite build) alike.
// Usage: node scripts/patch-excalidraw.mjs
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION = "0.18.1";

const DEV = "dist/dev/chunk-4FTI6OG3.js";
const PROD = "dist/prod/chunk-K2UTITRG.js";
const DEV_IFRAME_LIKE = `var isIframeLikeElement = (element) => {
  return !!element && (element.type === "iframe" || element.type === "embeddable");
};`;
// minified, isIframeLikeElement is gt in this chunk
const PROD_IFRAME_LIKE = `gt=e=>!!e&&(e.type==="iframe"||e.type==="embeddable")`;

/** `needs` must be in the file too: it makes sure the name the change calls is the function it means */
export const PATCHES = [
  {
    file: DEV, what: "renderLinkIcon", needs: DEV_IFRAME_LIKE,
    from: `var renderLinkIcon = (element, context, appState, elementsMap) => {
  if (element.link && !appState.selectedElementIds[element.id]) {`,
    to: `var renderLinkIcon = (element, context, appState, elementsMap) => {
  if (element.link && !isIframeLikeElement(element) && !appState.selectedElementIds[element.id]) {`,
  },
  {
    file: DEV, what: "isPointHittingLink", needs: DEV_IFRAME_LIKE,
    from: `var isPointHittingLink = (element, elementsMap, appState, [x, y], isMobile) => {
  if (!element.link || appState.selectedElementIds[element.id]) {`,
    to: `var isPointHittingLink = (element, elementsMap, appState, [x, y], isMobile) => {
  if (!element.link || isIframeLikeElement(element) || appState.selectedElementIds[element.id]) {`,
  },
  {
    file: PROD, what: "renderLinkIcon", needs: PROD_IFRAME_LIKE,
    from: `sp=(e,t,n,r)=>{if(e.link&&!n.selectedElementIds[e.id]){`,
    to: `sp=(e,t,n,r)=>{if(e.link&&!gt(e)&&!n.selectedElementIds[e.id]){`,
  },
  {
    file: PROD, what: "isPointHittingLink", needs: PROD_IFRAME_LIKE,
    from: `BO=(e,t,n,[r,o],i)=>!e.link||n.selectedElementIds[e.id]?!1:`,
    to: `BO=(e,t,n,[r,o],i)=>!e.link||gt(e)||n.selectedElementIds[e.id]?!1:`,
  },
  // Cards and embeds are drawn by their own markup (round corners, a shadow: styles.css). Excalidraw also drew each as a
  // square of its background with a line around it on the canvas, which showed at the corners; it draws nothing now.
  // The element keeps its background and stroke, so what is saved and what a click hits are as before.
  {
    file: DEV, what: "drawElementOnCanvas", needs: DEV_IFRAME_LIKE,
    from: `    case "rectangle":
    case "iframe":
    case "embeddable":
    case "diamond":
    case "ellipse": {
      context.lineJoin = "round";
      context.lineCap = "round";
      rc.draw(ShapeCache.get(element));`,
    to: `    case "embeddable":
      break;
    case "rectangle":
    case "iframe":
    case "diamond":
    case "ellipse": {
      context.lineJoin = "round";
      context.lineCap = "round";
      rc.draw(ShapeCache.get(element));`,
  },
  {
    file: PROD, what: "drawElementOnCanvas", needs: PROD_IFRAME_LIKE,
    from: `case"rectangle":case"iframe":case"embeddable":case"diamond":case"ellipse":{n.lineJoin="round",n.lineCap="round",t.draw(he.get(e));break}`,
    to: `case"embeddable":break;case"rectangle":case"iframe":case"diamond":case"ellipse":{n.lineJoin="round",n.lineCap="round",t.draw(he.get(e));break}`,
  },
];

const count = (text, part) => text.split(part).length - 1;

/** the installed package's folder, looking up from `from` as Node does; undefined when it is not installed */
export function findExcalidraw(from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const root = join(dir, "node_modules", "@excalidraw", "excalidraw");
    if (existsSync(join(root, "package.json"))) return root;
    if (dirname(dir) === dir) return undefined;
  }
}

function checkVersion(root) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (version !== VERSION) {
    throw new Error(`patch-excalidraw: written for Excalidraw ${VERSION}, found ${version}; check the link icon again and update ${fileURLToPath(import.meta.url)}`);
  }
}

/** the changes not in place yet, as "<file>: <function>"; a different version counts as none in place */
export function unpatched(root) {
  try { checkVersion(root); } catch { return PATCHES.map((p) => `${p.file}: ${p.what}`); }
  return PATCHES.filter((p) => count(readFileSync(join(root, p.file), "utf8"), p.to) !== 1).map((p) => `${p.file}: ${p.what}`);
}

/** applies what is missing and returns how many changes it made; throws, writing nothing, when one cannot be made */
export function patchExcalidraw(root) {
  checkVersion(root);
  const texts = new Map();
  let made = 0;
  for (const p of PATCHES) {
    const text = texts.get(p.file) ?? readFileSync(join(root, p.file), "utf8");
    if (count(text, p.to) === 1) { texts.set(p.file, text); continue; }
    if (count(text, p.from) !== 1 || !text.includes(p.needs)) {
      throw new Error(`patch-excalidraw: cannot find ${p.what} in ${p.file}; has the package changed?`);
    }
    texts.set(p.file, text.replace(p.from, () => p.to));
    made++;
  }
  for (const [file, text] of texts) {
    const path = join(root, file);
    if (text === readFileSync(path, "utf8")) continue;
    writeFileSync(`${path}.patching`, text);
    renameSync(`${path}.patching`, path);
  }
  return made;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const web = dirname(dirname(fileURLToPath(import.meta.url)));
  const root = findExcalidraw(web);
  if (!root) {
    console.log("patch-excalidraw: Excalidraw is not installed here, nothing to patch");
  } else {
    const made = patchExcalidraw(root);
    // Vite's dev server keeps its own bundle of Excalidraw until the lockfile changes; drop it so it takes the patch
    if (made) rmSync(join(web, "node_modules", ".vite"), { recursive: true, force: true });
    console.log(`patch-excalidraw: ${made} change(s) made, link icons and canvas squares off cards and embeds`);
  }
}
