import { ApiError } from "../api/client";
import { t } from "../i18n";

/** why a page or feed could not be read, by the server's error code */
export const FAILURE: Record<string, string> = {
  invalid_url: t("reader.failBadUrl"),
  blocked_address: t("reader.failPrivate"),
  fetch_failed: t("reader.failFetch"),
  timeout: t("reader.failTimeout"),
  too_large: t("reader.failTooLarge"),
  not_html: t("reader.failNotHtml"),
  no_content: t("reader.failNoContent"),
  invalid_body: t("reader.failNoFolder"),
  no_feed: t("reader.failNoFeed"),
  busy: t("reader.failBusy"),
  already_subscribed: t("reader.failSubscribed"),
};

/** the message for a failed read, or a general one */
export const readFailure = (err: unknown) => (err instanceof ApiError && FAILURE[err.code]) || t("reader.failOther");
