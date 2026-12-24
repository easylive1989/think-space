import { describe, it, expect, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createR2ObjectStore } from "../../src/infrastructure/backup/r2-object-store";
import { accountObjectStore } from "../../src/infrastructure/backup/account-object-store";

let server: Server | null = null;
afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

async function fakeR2(answer: (method: string, url: string, body: Buffer) => [number, string]) {
  const seen: { method: string; url: string; auth: string | undefined; sha: string | undefined; body: Buffer }[] = [];
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      seen.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, sha: req.headers["x-amz-content-sha256"] as string, body });
      const [status, text] = answer(req.method!, req.url!, body);
      res.writeHead(status).end(text);
    });
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server!.once("listening", r));
  const endpoint = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const store = createR2ObjectStore({ accountId: "acc", accessKeyId: "AKID", secretAccessKey: "secret", bucket: "think" }, { endpoint });
  return { store, seen };
}

describe("R2 object store", () => {
  it("puts objects under the bucket, signed with the access key", async () => {
    const { store, seen } = await fakeR2(() => [200, ""]);
    await store.put("files/books/a b.pdf", new Uint8Array([1, 2, 3]));
    expect(seen[0]).toMatchObject({ method: "PUT", url: "/think/files/books/a%20b.pdf", body: Buffer.from([1, 2, 3]) });
    expect(seen[0]!.auth).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/auto\/s3\/aws4_request/);
    expect(seen[0]!.sha).toMatch(/^[0-9a-f]{64}$/);
  });

  it("gets an object, and nothing for a missing one", async () => {
    const { store } = await fakeR2((_m, url) => (url.endsWith("/there") ? [200, "hello"] : [404, "<Error><Code>NoSuchKey</Code></Error>"]));
    expect(Buffer.from((await store.get("there"))!).toString()).toBe("hello");
    expect(await store.get("missing")).toBeUndefined();
  });

  it("deletes an object, a missing one too, and says so when R2 refuses", async () => {
    const { store, seen } = await fakeR2((_m, url) => (url.endsWith("/gone") ? [404, ""] : url.endsWith("/locked") ? [403, "AccessDenied"] : [204, ""]));
    await store.delete("files/attachments/a");
    await store.delete("gone");
    expect(seen.map((s) => [s.method, s.url])).toEqual([["DELETE", "/think/files/attachments/a"], ["DELETE", "/think/gone"]]);
    await expect(store.delete("locked")).rejects.toThrow(/R2 DELETE locked: 403/);
  });

  it("throws what R2 answered when it refuses", async () => {
    const { store } = await fakeR2(() => [403, "<Error><Code>AccessDenied</Code></Error>"]);
    await expect(store.put("x", new Uint8Array())).rejects.toThrow(/R2 PUT x: 403 .*AccessDenied/);
  });

  it("lists every object's size, page by page", async () => {
    const page = (keys: [string, number][], next?: string) => `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>
      <IsTruncated>${next ? "true" : "false"}</IsTruncated>${keys.map(([k, n]) => `<Contents><Key>${k}</Key><Size>${n}</Size></Contents>`).join("")}
      ${next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ""}</ListBucketResult>`;
    const { store, seen } = await fakeR2((_m, url) => (url.includes("continuation-token=t%2B1")
      ? [200, page([["files/b &amp; c.webp", 3]])]
      : [200, page([["db/a.ltx", 10], ["snapshots/s.db", 20]], "t+1")]));
    const all = [];
    for await (const o of store.list()) all.push(o);
    expect(all).toEqual([{ key: "db/a.ltx", size: 10 }, { key: "snapshots/s.db", size: 20 }, { key: "files/b & c.webp", size: 3 }]);
    expect(seen.map((s) => s.url)).toEqual(["/think?list-type=2&max-keys=1000", "/think?list-type=2&max-keys=1000&continuation-token=t%2B1"]);
    expect(seen[0]!.method).toBe("GET");
  });

  it("throws what R2 answered when it refuses a list", async () => {
    const { store } = await fakeR2(() => [403, "<Error><Code>AccessDenied</Code></Error>"]);
    await expect((async () => { for await (const _ of store.list()) void _; })()).rejects.toThrow(/R2 LIST: 403 .*AccessDenied/);
  });

  it("uses the account's R2 endpoint", () => {
    expect(createR2ObjectStore({ accountId: "acc", accessKeyId: "a", secretAccessKey: "s", bucket: "b" }).url("k"))
      .toBe("https://acc.r2.cloudflarestorage.com/b/k");
  });

  it("keeps an account's part of the bucket under its prefix, its snapshots where the lifecycle rule is (多帳號)", async () => {
    const list = (keys: [string, number][]) => `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>
      ${keys.map(([k, n]) => `<Contents><Key>${k}</Key><Size>${n}</Size></Contents>`).join("")}</ListBucketResult>`;
    const { store, seen } = await fakeR2((m, url) => (m !== "GET" ? [200, ""]
      : url.includes("prefix=snapshots") ? [200, list([["snapshots/accounts/bob/think-2026-11-13.db", 9]])]
      : [200, list([["accounts/bob/files/a.webp", 5], ["accounts/bob/think.db/ltx/0/1.ltx", 7]])]));
    const bob = accountObjectStore(store, "bob");
    await bob.put("snapshots/think-2026-11-13.db", new Uint8Array([1]));
    await bob.put("files/a.webp", new Uint8Array([2]));
    const all = [];
    for await (const o of bob.list()) all.push(o);
    expect(all).toEqual([{ key: "files/a.webp", size: 5 }, { key: "think.db/ltx/0/1.ltx", size: 7 }, { key: "snapshots/think-2026-11-13.db", size: 9 }]);
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual([
      "PUT /think/snapshots/accounts/bob/think-2026-11-13.db",
      "PUT /think/accounts/bob/files/a.webp",
      "GET /think?list-type=2&max-keys=1000&prefix=accounts%2Fbob%2F",
      "GET /think?list-type=2&max-keys=1000&prefix=snapshots%2Faccounts%2Fbob%2F",
    ]);
  });
});
