import { expect, test } from "vitest";
import { between, shifted } from "../src/diagram/settle";

test("a line part of the way to its new place", () => {
  const at = between("M0 0C10 0 20 30 30 30", "M10 0C20 0 30 50 40 50")!;
  expect(at(0)).toBe("M0 0C10 0 20 30 30 30");
  expect(at(0.5)).toBe("M5 0C15 0 25 40 35 40");
  expect(at(1)).toBe("M10 0C20 0 30 50 40 50");
  expect(between("-4.5", "5.5")!(0.5)).toBe("0.5");
});

test("lines drawn another way have nothing between them", () => {
  expect(between("M0 0L10 10", "M0 0C1 1 2 2 3 3")).toBeNull();
  // an arc going the other way round
  expect(between("M0 0A9 9 0 1 1 5 5", "M0 0A9 9 0 1 0 5 5")).toBeNull();
  expect(between("M0 0A9 9 0 1 1 5 5", "M2 0A9 9 0 1 1 7 5")!(0.5)).toBe("M1 0A9 9 0 1 1 6 5");
});

test("the line to a box just come starts as far away as the box", () => {
  expect(shifted("M0 0C10 0 20 30 30 30", 5, -2)).toBe("M5 -2C15 -2 25 28 35 28");
  expect(shifted("M0 0A9 9 0 1 1 5 5", 5, -2)).toBeNull();
});
