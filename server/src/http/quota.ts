import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppDeps, AppEnv } from "./app";

/** an account's uploads under way at once take no more memory than this (each is read whole before it is stored) */
const MAX_UPLOADING_BYTES = 256 * 1024 ** 2;

/** bytes of each account's uploads under way: counted as taken until they end, so uploads at once cannot pass the quota */
const uploading = new WeakMap<object, { bytes: number }>();

type Quota = NonNullable<AppDeps["quota"]>;

/** the owner's account's quota, when it has one: a visitor is never told a word about it (null) */
const quotaOf = (c: Context<AppEnv>, deps: Pick<AppDeps, "quota">): { quota: Quota; limit: number } | null => {
  const limit = c.get("owner") ? deps.quota?.limit() ?? null : null;
  return limit === null ? null : { quota: deps.quota!, limit };
};

/** 413 when the account is at its quota, or these bytes (and the uploads under way) would take it past; else null */
function overQuota(c: Context<AppEnv>, deps: Pick<AppDeps, "quota">, incoming: number): Response | null {
  const q = quotaOf(c, deps);
  if (!q) return null;
  const used = q.quota.used();
  const under = uploading.get(q.quota)?.bytes ?? 0;
  return used >= q.limit || used + under + incoming > q.limit ? c.json({ error: "quota_exceeded" }, 413) : null;
}

/**
 * 多帳號 Task 6: an account's disk is its images, books and videos (and its database); an upload that would take it
 * past its quota is refused with 413 quota_exceeded. After the owner check: a visitor gets the route's 401 as ever,
 * never a word about the quota. A site with no QUOTA_BYTES has none. An upload that does not say how large it is (no
 * Content-Length: browsers and the CLI always send one) cannot be measured and is refused (411); one under way counts
 * until it ends, and an account has at most MAX_UPLOADING_BYTES of them at once (429 uploads_busy)
 */
export function withinQuota(deps: Pick<AppDeps, "quota">) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const q = quotaOf(c, deps);
    if (!q) return next();
    const length = c.req.header("content-length");
    if (length === undefined || !/^\d+$/.test(length)) return c.json({ error: "length_required" }, 411);
    const incoming = Number(length);
    const refused = overQuota(c, deps, incoming);
    if (refused) return refused;
    const under = uploading.get(q.quota) ?? uploading.set(q.quota, { bytes: 0 }).get(q.quota)!;
    if (under.bytes + incoming > MAX_UPLOADING_BYTES) return c.json({ error: "uploads_busy" }, 429);
    under.bytes += incoming;
    try {
      await next();
    } finally {
      under.bytes -= incoming;
    }
  });
}

/**
 * The same for an upload that does not come as a request body of its own (the connector's upload_image): these bytes
 * counted as under way until `release`, or why not
 */
export function reserveUpload(quota: Quota | undefined, bytes: number): { release(): void } | "quota_exceeded" | "uploads_busy" {
  const limit = quota?.limit() ?? null;
  if (!quota || limit === null) return { release() {} };
  const under = uploading.get(quota) ?? uploading.set(quota, { bytes: 0 }).get(quota)!;
  const used = quota.used();
  if (used >= limit || used + under.bytes + bytes > limit) return "quota_exceeded";
  if (under.bytes + bytes > MAX_UPLOADING_BYTES) return "uploads_busy";
  under.bytes += bytes;
  let done = false;
  return { release() { if (!done) { done = true; under.bytes -= bytes; } } };
}
