import { describe, it, expect } from "vitest";
import { json, makeApp, CALLBACK } from "./helpers";

/** a request as @hono/node-server hands it over: the connection it came on, beside what its headers say */
const from = (address: string) => ({ incoming: { socket: { remoteAddress: address } } });
type App = ReturnType<typeof makeApp>["app"];
const guess = (app: App, address: string, forwarded?: string) => app.request("/api/auth/login", {
  method: "POST", ...json({ password: "nope" }),
  headers: { "content-type": "application/json", ...(forwarded ? { "x-forwarded-for": forwarded } : {}) },
}, from(address));

describe("whose guesses are counted, without a reverse proxy (TRUST_PROXY not set)", () => {
  it("counts wrong passwords by the connection's address, whatever X-Forwarded-For says", async () => {
    const { app } = makeApp({ trustProxy: false });
    for (let i = 0; i < 5; i++) expect((await guess(app, "203.0.113.5", `10.0.0.${i}`)).status).toBe(401);
    expect((await guess(app, "203.0.113.5", "10.0.0.99")).status).toBe(429);
    // and nobody else is held back by them
    expect((await guess(app, "203.0.113.6")).status).toBe(401);
  });

  it("counts wrong API tokens the same way", async () => {
    const { app } = makeApp({ trustProxy: false, apiToken: "t".repeat(40) });
    const withToken = (forwarded: string) => app.request("/api/spaces", {
      headers: { authorization: `Bearer ${"x".repeat(40)}`, "x-forwarded-for": forwarded },
    }, from("203.0.113.5"));
    for (let i = 0; i < 5; i++) expect((await withToken(`10.0.0.${i}`)).status).toBe(401);
    expect((await withToken("10.0.0.99")).status).toBe(429);
  });

  it("counts a connector's registrations the same way", async () => {
    const { app } = makeApp({ trustProxy: false });
    const register = (forwarded: string) => app.request("/api/oauth/register", {
      method: "POST", ...json({ redirect_uris: [CALLBACK] }),
      headers: { "content-type": "application/json", "x-forwarded-for": forwarded },
    }, from("203.0.113.5"));
    for (let i = 0; i < 10; i++) expect((await register(`10.0.0.${i}`)).status).toBe(201);
    expect((await register("10.0.0.99")).status).toBe(429);
  });
});

describe("whose guesses are counted, behind a reverse proxy (TRUST_PROXY=true)", () => {
  it("tells visitors apart by the last address of X-Forwarded-For, the one the proxy wrote", async () => {
    const { app } = makeApp({ trustProxy: true });
    for (let i = 0; i < 5; i++) await guess(app, "172.20.0.2", `10.0.0.${i}, 9.9.9.9`);
    expect((await guess(app, "172.20.0.2", "10.0.0.99, 9.9.9.9")).status).toBe(429);
    expect((await guess(app, "172.20.0.2", "8.8.8.8")).status).toBe(401);
  });

  it("falls back to the connection's address when the header is missing", async () => {
    const { app } = makeApp({ trustProxy: true });
    for (let i = 0; i < 5; i++) await guess(app, "203.0.113.5");
    expect((await guess(app, "203.0.113.5")).status).toBe(429);
    expect((await guess(app, "203.0.113.6")).status).toBe(401);
  });
});

describe("one visitor's addresses", () => {
  it("counts a whole IPv6 /64 as one: a visitor is given all of it", async () => {
    const { app } = makeApp({ trustProxy: false });
    for (let i = 0; i < 5; i++) expect((await guess(app, `2001:db8:1:2::${i + 1}`)).status).toBe(401);
    expect((await guess(app, "2001:db8:1:2:ffff:1:2:3")).status).toBe(429);
    expect((await guess(app, "2001:db8:1:3::1")).status).toBe(401);
  });

  it("does so behind a proxy too", async () => {
    const { app } = makeApp({ trustProxy: true });
    for (let i = 0; i < 5; i++) await guess(app, "172.20.0.2", `2001:db8::${i + 1}`);
    expect((await guess(app, "172.20.0.2", "2001:DB8:0:0:9::9")).status).toBe(429);
  });

  it("tells IPv4 visitors apart on a dual-stack socket, where they come as ::ffff:a.b.c.d", async () => {
    const { app } = makeApp({ trustProxy: false });
    for (let i = 0; i < 5; i++) await guess(app, "::ffff:203.0.113.5");
    expect((await guess(app, "203.0.113.5")).status).toBe(429);
    expect((await guess(app, "::ffff:203.0.113.6")).status).toBe(401);
  });
});
