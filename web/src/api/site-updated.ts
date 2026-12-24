import { ApiError } from "./client";
import { t } from "../i18n";

/**
 * The site was deployed again since this tab opened: code it loads on demand (the AI keys, sent as a job starts) has
 * other names in the new build, so it cannot be loaded until the page is reloaded (ApiError "site_updated", client.ts).
 */
export const isSiteUpdated = (err: unknown) => err instanceof ApiError && err.code === "site_updated";

/** what the page says when it is */
export const SITE_UPDATED = t("api.updated");

export const reloadPage = () => window.location.reload();
