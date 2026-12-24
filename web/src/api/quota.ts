import { ApiError } from "./client";
import { t } from "../i18n";

/** 多帳號 Task 6: an upload past the account's disk quota (413 quota_exceeded) */
export const isQuotaFull = (err: unknown) => err instanceof ApiError && err.code === "quota_exceeded";

/** what the page says when it is */
export const QUOTA_FULL = __TRIAL__ ? t("trial.filesFull") : t("api.full");
