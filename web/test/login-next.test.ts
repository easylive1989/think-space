import { describe, expect, it } from "vitest";
import { loginNext } from "../src/pages/login-next";

describe("loginNext", () => {
  it("goes back to the page on this site that sent the owner to log in", () => {
    expect(loginNext("?next=%2Foauth%2Fauthorize%3Fclient_id%3Dabc%26state%3Dx")).toBe("/oauth/authorize?client_id=abc&state=x");
    expect(loginNext("?next=/spaces")).toBe("/spaces");
  });

  it("goes home otherwise", () => {
    for (const s of ["", "?next=", "?next=https://evil.example", "?next=//evil.example/x", "?next=/\\evil.example", "?next=javascript:alert(1)"]) {
      expect(loginNext(s), s).toBe("/");
    }
  });
});
