import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { Plugin } from "vite";

const ICONS = fileURLToPath(new URL("./src/icons", import.meta.url));
const hashOf = (data: string | Buffer) => createHash("sha256").update(data).digest("hex").slice(0, 8);

/** the app's colours: the brand blue of the favicon (index.html's theme-color) and the page's background */
const THEME = "#2563eb";
const BACKGROUND = "#ffffff";

function files() {
  const icons = [192, 512].map((size) => {
    const source = readFileSync(join(ICONS, `icon-${size}.png`));
    return { size, source, fileName: `assets/icon-${size}-${hashOf(source)}.png` };
  });
  const manifest = JSON.stringify({
    name: "Think Space",
    short_name: "Think Space",
    lang: "zh-Hant",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: THEME,
    background_color: BACKGROUND,
    icons: icons.map(({ size, fileName }) => ({ src: `/${fileName}`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" })),
  }, null, 2);
  return { icons, manifest, manifestName: `assets/manifest-${hashOf(manifest)}.webmanifest` };
}

/** the logo's size on the launch screen, in CSS pixels: index.html's #splash svg */
const SPLASH_LOGO = 96;

/**
 * iPhones' screens (portrait, CSS pixels and pixel ratio): a home-screen app shows the launch image whose media
 * query matches, and a plain white screen on any other. iPhone SE (1st) through iPhone 17 and Air.
 */
const LAUNCH_SCREENS: { width: number; height: number; ratio: number }[] = [
  { width: 320, height: 568, ratio: 2 },
  { width: 375, height: 667, ratio: 2 },
  { width: 414, height: 736, ratio: 3 },
  { width: 375, height: 812, ratio: 3 },
  { width: 414, height: 896, ratio: 2 },
  { width: 414, height: 896, ratio: 3 },
  { width: 390, height: 844, ratio: 3 },
  { width: 428, height: 926, ratio: 3 },
  { width: 393, height: 852, ratio: 3 },
  { width: 430, height: 932, ratio: 3 },
  { width: 402, height: 874, ratio: 3 },
  { width: 440, height: 956, ratio: 3 },
  { width: 420, height: 912, ratio: 3 },
];

function launchImages() {
  const logo = readFileSync(join(ICONS, "favicon.svg"));
  return LAUNCH_SCREENS.map((screen) => {
    const { width, height, ratio } = screen;
    const media = `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait)`;
    const fileName = `assets/launch-${width * ratio}x${height * ratio}-${hashOf(Buffer.concat([logo, Buffer.from(media)]))}.png`;
    /** white, with the logo in the middle at #splash's size: the same picture as the page that follows it */
    const render = async () => {
      const size = SPLASH_LOGO * ratio;
      const mark = await sharp(logo, { density: (72 * size) / 64 }).resize(size, size).png().toBuffer();
      return sharp({ create: { width: width * ratio, height: height * ratio, channels: 3, background: "#ffffff" } })
        .composite([{ input: mark, gravity: "center" }])
        .png({ compressionLevel: 9, palette: true })
        .toBuffer();
    };
    return { media, fileName, render };
  });
}

/**
 * The web app manifest, so a phone's "Add to Home Screen" opens the site as an app: no address bar, no browser
 * toolbar. Written under /assets/ with a hash in its name (the server caches /assets/ for good) and linked from
 * index.html, with iOS's launch images; only in the build, which is what production and the e2e scenarios serve. It names no space, article
 * or anything else of the owner's, so a visitor may fetch it like any other asset.
 */
export function webManifest(): Plugin {
  const built = files();
  const launch = launchImages();
  return {
    name: "think-web-manifest",
    apply: "build",
    transformIndexHtml() {
      return [
        { tag: "link", attrs: { rel: "manifest", href: `/${built.manifestName}` }, injectTo: "head" },
        // iOS ignores the manifest's background_color: without these a home-screen app opens on a blank white screen
        ...launch.map(({ media, fileName }) => ({ tag: "link", attrs: { rel: "apple-touch-startup-image", media, href: `/${fileName}` }, injectTo: "head" as const })),
      ];
    },
    async generateBundle() {
      for (const icon of built.icons) this.emitFile({ type: "asset", fileName: icon.fileName, source: icon.source });
      this.emitFile({ type: "asset", fileName: built.manifestName, source: built.manifest });
      for (const image of launch) this.emitFile({ type: "asset", fileName: image.fileName, source: await image.render() });
    },
  };
}
