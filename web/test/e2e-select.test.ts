import { describe, expect, it } from "vitest";
import { selectScenarios } from "../e2e/select";

const ALL = ["reader", "ask", "perf", "canvas", "books"];

describe("which e2e scenarios a run is for", () => {
  it("is all of them, in order, or those named", () => {
    expect(selectScenarios(ALL, [])).toEqual(["ask", "books", "canvas", "perf", "reader"]);
    expect(selectScenarios(ALL, ["reader", "canvas"])).toEqual(["canvas", "reader"]);
  });
  it("is not changed by how many run at a time", () => {
    expect(selectScenarios(ALL, ["reader", "--jobs=2"])).toEqual(["reader"]);
  });
  it("leaves out those skipped", () => {
    expect(selectScenarios(ALL, ["--skip=perf,ask"])).toEqual(["books", "canvas", "reader"]);
  });
  it("gives every scenario to one part and no more", () => {
    const parts = [1, 2, 3].map((n) => selectScenarios(ALL, [`--shard=${n}/3`, "--skip=perf"]));
    expect(parts).toEqual([["ask", "reader"], ["books"], ["canvas"]]);
  });
  it("refuses a name or an option there is not, instead of passing with nothing run", () => {
    expect(() => selectScenarios(ALL, ["canvass"])).toThrow("no such scenario: canvass");
    expect(() => selectScenarios(ALL, ["--skip=nothing"])).toThrow("no such scenario: nothing");
    expect(() => selectScenarios(ALL, ["--only=ask"])).toThrow("unknown option");
    for (const shard of ["0/4", "5/4", "x"]) expect(() => selectScenarios(ALL, [`--shard=${shard}`])).toThrow("--shard");
  });
});
