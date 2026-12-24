import type { PlainKey } from "../i18n";

/**
 * 「正式版才有」(2026-12-19, Paul's ask: the trial looks as the site does): what needs the site's server is shown in the
 * trial where the site shows it, and pressing it says so here, asking nothing of anyone. Only the trial's build calls
 * these (each call is behind __TRIAL__), so the site's build carries none of it; nothing but types imported here, or the site's
 * build would keep an empty chunk of it (the mark 「正式版」 is t("siteOnly.badge")). The dialog and the settings' note are in TrialPages.tsx.
 */
export type SiteFeature = "ask" | "feeds" | "brief" | "translate" | "transcribe" | "history" | "copyLink" | "bookmark" | "video" | "uploadFiles";

/** what each is called (the dialog's title says it is the site's) and what it does */
export const FEATURES: Record<SiteFeature, { name: PlainKey; what: PlainKey }> = {
  ask: { name: "siteOnly.ask", what: "siteOnly.askWhat" },
  feeds: { name: "siteOnly.feeds", what: "siteOnly.feedsWhat" },
  brief: { name: "siteOnly.brief", what: "siteOnly.briefWhat" },
  translate: { name: "siteOnly.translate", what: "siteOnly.translateWhat" },
  transcribe: { name: "siteOnly.transcribe", what: "siteOnly.transcribeWhat" },
  history: { name: "siteOnly.history", what: "siteOnly.historyWhat" },
  copyLink: { name: "siteOnly.copyLink", what: "siteOnly.copyLinkWhat" },
  bookmark: { name: "siteOnly.bookmark", what: "siteOnly.bookmarkWhat" },
  video: { name: "siteOnly.video", what: "siteOnly.videoWhat" },
  uploadFiles: { name: "siteOnly.uploadFiles", what: "siteOnly.uploadFilesWhat" },
};

export const listeners = /* @__PURE__ */ new Set<(feature: SiteFeature, opener: HTMLElement | null) => void>();

/** says that `feature` is the site's; focus goes back to where it was (or to `back`) once the dialog is closed */
export function showSiteOnly(feature: SiteFeature, back?: HTMLElement) {
  // where the focus is now (or `back`, for an opener that goes away as it is pressed): by the time the dialog is
  // drawn, it is in the dialog
  const opener = back ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  for (const l of listeners) l(feature, opener);
}


