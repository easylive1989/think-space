import { createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";
import type { ObjectStore } from "../../application/backup";

const unescapeXml = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp);/g, (_m, e: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[e]!);
const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1];

export interface R2Settings { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }

const TIMEOUT_MS = 5 * 60_000;

/** Cloudflare R2 through its S3 API (path-style, SigV4). endpoint: another address, for tests */
export function createR2ObjectStore(r2: R2Settings, opts: { endpoint?: string } = {}): ObjectStore & { url(key: string): string } {
  const client = new AwsClient({ accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey, service: "s3", region: "auto" });
  const endpoint = opts.endpoint ?? `https://${r2.accountId}.r2.cloudflarestorage.com`;
  const bucketUrl = `${endpoint}/${encodeURIComponent(r2.bucket)}`;
  const url = (key: string) => `${endpoint}/${encodeURIComponent(r2.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const signal = (given?: AbortSignal) => (given ? AbortSignal.any([given, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS));
  const refused = async (method: string, key: string, res: Response) =>
    new Error(`R2 ${method}${key ? ` ${key}` : ""}: ${res.status} ${(await res.text().catch(() => "")).slice(0, 300)}`);

  return {
    url,
    async put(key, body, given) {
      // the body's hash is signed too, so R2 refuses a body changed or cut short on the way
      const sha = createHash("sha256").update(body).digest("hex");
      const res = await client.fetch(url(key), { method: "PUT", body: body as Uint8Array<ArrayBuffer>, headers: { "x-amz-content-sha256": sha }, signal: signal(given) });
      if (!res.ok) throw await refused("PUT", key, res);
      await res.arrayBuffer();
    },
    async get(key, given) {
      const res = await client.fetch(url(key), { method: "GET", signal: signal(given) });
      if (res.status === 404) {
        await res.arrayBuffer();
        return undefined;
      }
      if (!res.ok) throw await refused("GET", key, res);
      return new Uint8Array(await res.arrayBuffer());
    },
    async delete(key, given) {
      const res = await client.fetch(url(key), { method: "DELETE", signal: signal(given) });
      if (!res.ok && res.status !== 404) throw await refused("DELETE", key, res);
      await res.arrayBuffer();
    },
    // ListObjectsV2, a thousand objects a request (a Class A operation each)
    async *list(given, prefix) {
      let token: string | undefined;
      do {
        const query = `list-type=2&max-keys=1000${prefix ? `&prefix=${encodeURIComponent(prefix)}` : ""}${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`;
        const res = await client.fetch(`${bucketUrl}?${query}`, { method: "GET", signal: signal(given) });
        if (!res.ok) throw await refused("LIST", "", res);
        const xml = await res.text();
        for (const [, body] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          yield { key: unescapeXml(tag(body!, "Key") ?? ""), size: Number(tag(body!, "Size") ?? 0) };
        }
        token = tag(xml, "IsTruncated") === "true" ? tag(xml, "NextContinuationToken") : undefined;
        if (token !== undefined) token = unescapeXml(token);
      } while (token);
    },
  };
}
