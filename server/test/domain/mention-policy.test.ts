import { describe, it, expect } from "vitest";
import { redactMentions, unseenSummary } from "../../src/domain/mention-policy";

const canSee = (id: string) => id === "pub";

describe("mention policy", () => {
  it("leaves the owner's text alone", () => {
    expect(redactMentions("[[hid|秘密]]", "owner", canSee)).toBe("[[hid|秘密]]");
  });

  it("drops the label of a mention a visitor may not see, keeping table escapes", () => {
    expect(redactMentions("看 [[pub|公開]] 和 [[hid|秘密]]", "visitor", canSee)).toBe("看 [[pub|公開]] 和 [[hid|]]");
    expect(redactMentions("| [[hid\\|秘密]] |", "visitor", canSee)).toBe("| [[hid\\|]] |");
  });

  it("answers an unseen target as private to visitors and deleted to the owner", () => {
    expect(unseenSummary("visitor", "x")).toEqual({ status: "private", id: "x" });
    expect(unseenSummary("owner", "x")).toEqual({ status: "deleted", id: "x" });
  });
});
