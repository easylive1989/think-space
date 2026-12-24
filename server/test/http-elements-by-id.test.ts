import { describe, it, expect } from "vitest";
import { buildCard } from "@think/shared";
import { makeApp, login } from "./helpers";

describe("GET /api/spaces/<id>/elements?ids=", () => {
  it("answers only those elements still there, with the revision they were read at, and refuses a visitor as for a missing space", async () => {
    const { app, services } = makeApp();
    const cookie = await login(app);
    services.spaces.create("A");
    const a = buildCard({ kind: "sticky", text: "一", x: 0, y: 0, index: "a0" });
    const b = buildCard({ kind: "sticky", text: "二", x: 300, y: 0, index: "a1" });
    services.canvas.save("s1", { upserts: [a, b], deletes: [] });
    services.canvas.save("s1", { upserts: [], deletes: [b.id] });
    const res = await app.request(`/api/spaces/s1/elements?ids=${a.id},${b.id},nope`, { headers: { cookie } });
    const body = await res.json();
    expect(body.elements.map((e: any) => [e.id, e.text])).toEqual([[a.id, "一"]]);
    const whole = await (await app.request("/api/spaces/s1/elements", { headers: { cookie } })).json();
    expect(body.revision).toBe(whole.revision);
    expect(body.sharedCards).toEqual({});
    const hidden = await app.request(`/api/spaces/s1/elements?ids=${a.id}`);
    const missing = await app.request(`/api/spaces/zzz/elements?ids=${a.id}`);
    expect(hidden.status).toBe(401);
    expect(await hidden.text()).toBe(await missing.text());
  });
});
