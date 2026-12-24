import { describe, it, expect } from "vitest";
import type { ElementInput } from "@think/shared";
import { makeApp, login } from "./helpers";

const sticky = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("公開書"); ctx.services.spaces.create("隱藏書");
  ctx.services.canvas.save("s1", { upserts: [sticky("p1", "公開卡\n看 [[h1|秘密卡]]"), sticky("p2", "第二張")], deletes: [] });
  ctx.services.canvas.save("s2", { upserts: [sticky("h1", "秘密卡")], deletes: [] });
  return { ...ctx, cookie };
}

describe("relations api", () => {
  it("answers a visitor's elements and lookups with the same 401, whatever the ids", async () => {
    const { app, cookie } = await setup();
    const answers = await Promise.all(["/api/spaces/s1/elements", "/api/spaces/zzz/elements", "/api/spaces/s1/revision",
      "/api/elements/lookup?ids=h1,p2", "/api/elements/lookup?ids=s1", "/api/elements/lookup?ids=zzz"].map(async (path) => {
      const res = await app.request(path);
      return `${res.status} ${await res.text()}`;
    }));
    expect(new Set(answers)).toEqual(new Set(['401 {"error":"unauthorized"}']));
    const owner = await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).text();
    expect(owner).toContain("[[h1|秘密卡]]");
  });

  it("looks up summaries for the owner", async () => {
    const { app, cookie } = await setup();
    const owner = await (await app.request("/api/elements/lookup?ids=h1", { headers: { cookie } })).json();
    expect(owner[0]).toMatchObject({ status: "ok", label: "秘密卡" });
  });

  it("validates lookup ids", async () => {
    const { app, cookie } = await setup();
    const many = Array.from({ length: 201 }, (_, i) => `e${i}`).join(",");
    for (const q of ["", "?ids=", "?ids=bad%20id", `?ids=${many}`]) {
      const res = await app.request(`/api/elements/lookup${q}`, { headers: { cookie } });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_body" });
    }
  });

  it("searches mention targets for the owner only", async () => {
    const { app, cookie } = await setup();
    expect((await app.request("/api/elements/search?q=卡")).status).toBe(401);
    const res = await (await app.request(`/api/elements/search?q=${encodeURIComponent("卡")}&spaceId=s2&limit=5`, { headers: { cookie } })).json();
    expect(res.map((s: any) => s.id)).toEqual(["h1", "p1"]);
    expect((await app.request("/api/elements/search?limit=999", { headers: { cookie } })).status).toBe(400);
  });

  it("serves relations to the owner only, refusing a visitor alike for any card and a missing one", async () => {
    const { app, cookie } = await setup();
    const answers = await Promise.all(["p1", "h1", "zzz"].map(async (id) => {
      const res = await app.request(`/api/elements/${id}/relations`);
      return `${res.status} ${await res.text()}`;
    }));
    expect(new Set(answers)).toEqual(new Set(['401 {"error":"unauthorized"}']));
    const owner = await (await app.request("/api/elements/p1/relations", { headers: { cookie } })).json();
    expect(owner.mentions).toEqual([expect.objectContaining({ status: "ok", id: "h1" })]);
    expect((await app.request("/api/elements/zzz/relations", { headers: { cookie } })).status).toBe(404);
  });
});

describe("space mentions api", () => {
  it("serves who mentions a space to the owner only, refusing a visitor alike for any space and a missing one", async () => {
    const { app, cookie, services } = await setup();
    services.canvas.save("s2", { upserts: [sticky("h2", "秘密筆記 [[s1|公開書]]")], deletes: [] });
    services.canvas.save("s1", { upserts: [sticky("p3", "見 [[s2|隱藏書]] 與 [[s1|公開書]]")], deletes: [] });

    const answers = await Promise.all(["s1", "s2", "zzz"].map(async (id) => {
      const res = await app.request(`/api/spaces/${id}/mentioned-by`);
      return `${res.status} ${await res.text()}`;
    }));
    expect(new Set(answers)).toEqual(new Set(['401 {"error":"unauthorized"}']));

    const owner = await (await app.request("/api/spaces/s2/mentioned-by", { headers: { cookie } })).json();
    expect(owner.map((s: any) => s.id)).toEqual(["p3"]);
    expect((await (await app.request("/api/spaces/s1/mentioned-by", { headers: { cookie } })).json()).map((s: any) => s.id).sort())
      .toEqual(["h2", "p3"]);
    expect((await app.request("/api/spaces/zzz/mentioned-by", { headers: { cookie } })).status).toBe(404);
  });

});
