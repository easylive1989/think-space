import { describe, it, expect } from "vitest";
import { makeApp, login } from "./helpers";

describe("cards API", () => {
  it("is the owner's alone: one refusal, whatever is asked", async () => {
    const { app, services } = makeApp();
    services.spaces.create("書");
    const bodies = new Set<string>();
    for (const path of ["/api/cards", "/api/cards?kind=quote", "/api/cards?space=s1", "/api/cards?kind=nope", "/api/cards?q=%E7%94%B2"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
  });

  it("lists the owner's cards a page at a time", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    services.spaces.create("書");
    services.canvas.save("s1", {
      upserts: ["甲", "乙", "丙"].map((t, i) => ({ id: `c${i}`, kind: "sticky" as const, text: t, data: { type: "embeddable" } })),
      deletes: [],
    });
    const first = await (await app.request("/api/cards?limit=2", { headers: { cookie } })).json();
    expect(first.cards).toHaveLength(2);
    expect(first.next).toEqual(expect.any(String));
    const rest = await (await app.request(`/api/cards?limit=2&before=${encodeURIComponent(first.next)}`, { headers: { cookie } })).json();
    expect(rest.cards).toHaveLength(1);
    expect(rest.next).toBeNull();
    expect((await app.request("/api/cards?kind=nope", { headers: { cookie } })).status).toBe(400);
    expect((await app.request("/api/cards?limit=0", { headers: { cookie } })).status).toBe(400);
    expect(await (await app.request("/api/cards?before=junk", { headers: { cookie } })).json()).toEqual({ error: "invalid_cursor" });
  });

  it("finds the owner's cards by their words (?q=)", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    services.spaces.create("書");
    services.canvas.save("s1", {
      upserts: ["甲 想法", "乙", "丙 想法"].map((t, i) => ({ id: `c${i}`, kind: "sticky" as const, text: t, data: { type: "embeddable" } })),
      deletes: [],
    });
    const found = await (await app.request(`/api/cards?q=${encodeURIComponent("想法")}`, { headers: { cookie } })).json();
    expect(found.cards.map((c: { id: string }) => c.id).sort()).toEqual(["c0", "c2"]);
    expect((await app.request(`/api/cards?q=${"x".repeat(201)}`, { headers: { cookie } })).status).toBe(400);
  });
});
