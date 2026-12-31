import { createRoot } from "react-dom/client";
import App from "./App";
import { DEFAULT_SIDE_WIDTH, readSideWidth, showSideWidth } from "./shell/side-width";
import { READER_SIDE_COLUMN, readEdgeWidth, showEdgeWidth } from "./shell/edge-width";
import { deviceStorage } from "./ui/device-storage";
import { hideSplash } from "./ui/splash";
import { showScrollBarsWhileScrolling } from "./ui/scroll-hint";
import { sendLinksOutOfHomeScreenApp } from "./ui/home-screen-links";
import { browserPage, browserWorker, takeOver } from "./trial/take-over";
import { TrialUnsupported } from "./trial/TrialPages";
import { followHistory } from "./shell/site-location";
import { keepShell } from "./shell/service-worker";
import { htmlLang } from "./i18n/locale";

// the page's language (index.html says zh-Hant until here)
document.documentElement.lang = htmlLang();

// the side columns' width dragged on this device, before anything is drawn
const sideWidth = readSideWidth(deviceStorage());
if (sideWidth !== DEFAULT_SIDE_WIDTH) showSideWidth(sideWidth);
const edgeWidth = readEdgeWidth(READER_SIDE_COLUMN, deviceStorage());
if (edgeWidth !== READER_SIDE_COLUMN.initial) showEdgeWidth(READER_SIDE_COLUMN, edgeWidth);
// the article's thin scroll bar, seen only while it scrolls
showScrollBarsWhileScrolling(document, ".reader-main");
// opened from an iPhone's home screen: another site's page opens in Safari, not in the app's place
sendLinksOutOfHomeScreenApp(document);

// how the pages follow one another, and where each was left (not in a frame, whose tab is the page's around it)
if (window.parent === window) followHistory();

const root = createRoot(document.getElementById("root")!);
if (__TRIAL__) {
  // the trial's /api/* is its Service Worker: nothing is drawn until it answers this page (trial/take-over)
  void takeOver(browserWorker(), browserPage).then((taken) => {
    if (taken === "ready") root.render(<App />);
    else if (taken === "unsupported") {
      hideSplash();
      root.render(<TrialUnsupported />);
    }
  });
} else {
  // no StrictMode: double mounting disturbs Excalidraw and the performance measurements (P1)
  root.render(<App />);
  keepShell();
}
