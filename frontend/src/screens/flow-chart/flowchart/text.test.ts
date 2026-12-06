import { describe, expect, it } from "vitest";
import { optionStatus, statusText, wrap } from "./text";

describe("wrap", () => {
  it("keeps short text on one line", () => {
    expect(wrap("Choose 1", 20)).toEqual(["Choose 1"]);
  });
  it("breaks at word boundaries", () => {
    expect(wrap("11 of those credits with a CSCI designator", 20)).toEqual(["11 of those credits", "with a CSCI", "designator"]);
  });
  it("ends the last allowed line with an ellipsis when text is cut", () => {
    expect(wrap("Other routes: Acceptable Honors Math Substitutions, Option 3", 22, 2)).toEqual(["Other routes:", "Acceptable Honors…"]);
  });
  it("shortens a single word longer than the line", () => {
    expect(wrap("Supercalifragilistic", 8)).toEqual(["Superca…"]);
  });
});

describe("status text", () => {
  it("describes each status without relying on color", () => {
    expect(statusText("done", "Fall 2025")).toBe("✓ Completed");
    expect(statusText("prog", "Fall 2026")).toBe("In progress");
    expect(statusText("plan", "Spring 2027")).toBe("Spring 2027");
    expect(statusText("none", null)).toBe("Not planned");
    expect(optionStatus({ code: "CSCI 5521", status: "none", term: null })).toBe("");
  });
});
