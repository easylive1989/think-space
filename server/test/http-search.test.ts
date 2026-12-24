import { describe, it, expect } from "vitest";
import type { ElementInput } from "@think/shared";
import { makeApp, login } from "./helpers";

const sticky = (id: string, text: string): ElementInput => ({ id, kind: "sticky", text, data: { type: "embeddable" } });

async function setup() {
  const ctx = makeApp();
  const cookie = await login(ctx.app);
  ctx.services.spaces.create("公開書"); ctx.services.spaces.create("隱藏書");
  ctx.services.canvas.save("s1", { upserts: [sticky("p1", "認知偏誤 [[h1|秘密卡]]")], deletes: [] });
  ctx.services.canvas.save("s2", { upserts: [sticky("h1", "秘密卡 偏誤")], deletes: [] });
  return { ...ctx, cookie };
}
const q = (s: string) => `/api/search?q=${encodeURIComponent(s)}`;

describe("search api", () => {
  it("searches for the owner only: a visitor gets the same refusal whatever they ask", async () => {
    const { app, cookie } = await setup();
    const owner = await (await app.request(q("偏"), { headers: { cookie } })).json();
    expect(owner.elements.map((e: any) => e.element.id).sort()).toEqual(["h1", "p1"]);
    const answers = await Promise.all([q("偏"), q("秘密"), q("沒有這個詞"), "/api/search"].map(async (path) => {
      const res = await app.request(path);
      return `${res.status} ${await res.text()}`;
    }));
    expect(new Set(answers)).toEqual(new Set(['401 {"error":"unauthorized"}']));
  });

  it("validates the query and limit", async () => {
    const { app, cookie } = await setup();
    for (const path of ["/api/search", q("   "), q("x".repeat(201)), `${q("偏")}&limit=0`, `${q("偏")}&limit=101`, `${q("偏")}&limit=abc`]) {
      const res = await app.request(path, { headers: { cookie } });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_body" });
    }
    expect((await app.request(`${q("偏")}&limit=100`, { headers: { cookie } })).status).toBe(200);
  });
});
