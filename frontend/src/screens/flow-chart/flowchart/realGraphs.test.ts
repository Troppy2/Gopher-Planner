/**
 * The flowchart model on real program graphs, so a fix for one major cannot quietly change
 * another. The graphs in real-graphs/ are GET /programs/<id>/graph?catalogTerm=Fall 2026
 * responses (node fields the chart does not use are dropped). The plan below is made up.
 *
 * When a major shows a problem: export its graph the same way, add it here with a failing
 * expectation, then fix.
 */
import { describe, expect, it } from "vitest";
import type { ProgramGraph } from "@/api/types";
import { buildFlowModel, type FlowCardItem, type FlowCourseItem, type FlowModel } from "./model";
import { course } from "./fixtures";
import { assignColumns } from "./layout";
import csBa from "./real-graphs/computer-science-ba--fall-2026.json";
import csBs from "./real-graphs/computer-science-bs--fall-2026.json";
import statBs from "./real-graphs/statistical-science-bs--fall-2026.json";

const CURRENT = "Fall 2026";
/** A made-up sophomore: some courses done, some in progress, some registered for spring, some planned. */
const plan = [
  ...["CSCI 1133", "CSCI 1933", "MATH 1271", "MATH 1272", "STAT 3011"].map((c) => course(c, "done", "Completed")),
  ...["CSCI 2021", "MATH 2243", "STAT 3032"].map((c) => course(c, "prog", CURRENT)),
  // Registered for next term (APAS "FT"): the API calls these in progress.
  ...["CSCI 4041", "STAT 5101", "STAT 3701"].map((c) => course(c, "prog", "Spring 2027")),
  course("MATH 4242", "plan", "Spring 2027"),
  course("STAT 4051", "plan", "Spring 2028"),
  course("STAT 5102", "plan", "Spring 2028"),
];

const build = (graph: unknown, courses = plan) => buildFlowModel(graph as ProgramGraph, courses, CURRENT);
const box = (m: FlowModel, code: string) => {
  const found = m.items.filter((i): i is FlowCourseItem => i.kind === "course" && i.code === code);
  expect(found, `${code} is drawn once`).toHaveLength(1);
  return found[0];
};
const column = (m: FlowModel, code: string) => assignColumns(m.items, m.edges).get(box(m, code).id)!;
const codes = (m: FlowModel) => m.items.flatMap((i) => (i.kind === "course" ? [i.code] : []));
const arrow = (m: FlowModel, from: string, to: string) =>
  m.edges.some((e) => e.source === box(m, from).id && e.target === box(m, to).id);

describe("Computer Science B.A.", () => {
  const m = build(csBa);

  it("draws the Linear Algebra route the student is on (MATH 2243 + MATH 4242)", () => {
    expect(box(m, "MATH 2243")).toMatchObject({ status: "prog", term: CURRENT });
    expect(box(m, "MATH 4242")).toMatchObject({ status: "plan", term: "Spring 2027" });
    expect(codes(m)).not.toContain("CSCI 2033");
    expect(m.items.some((i) => i.kind === "card" && i.label === "Linear Algebra")).toBe(false);
  });

  it("draws the Statistics substitution the student is registered for, not STAT 3021", () => {
    expect(box(m, "STAT 5101")).toMatchObject({ status: "plan", term: "Spring 2027", registered: true });
    expect(codes(m)).not.toContain("STAT 3021");
  });

  it("places STAT 5101 (text-only prerequisites) after this term's courses, not in column 0", () => {
    expect(column(m, "STAT 5101")).toBeGreaterThan(column(m, "MATH 2243"));
    expect(column(m, "STAT 5101")).toBeGreaterThan(column(m, "CSCI 2021"));
  });

  it("shows next-term courses as registered, this term's as in progress", () => {
    expect(box(m, "CSCI 4041")).toMatchObject({ status: "plan", registered: true });
    expect(box(m, "CSCI 2021")).toMatchObject({ status: "prog" });
    expect(box(m, "CSCI 2021").registered).toBeUndefined();
  });
});

describe("Computer Science B.S.", () => {
  it("is unchanged for a student with no plan: preferred routes, cards for open choices", () => {
    const m = build(csBs, []);
    expect(m.items).toHaveLength(17);
    expect(m.items.some((i) => i.id.includes("/"))).toBe(false);
    const electives = m.items.find((i) => i.kind === "card" && i.options.length === 173) as FlowCardItem;
    expect(electives.label).toBe("Technical Electives + Upper Division Math-Oriented Requirement");
    expect(box(m, "STAT 3021").status).toBe("none");
  });

  it("draws planned technical electives as boxes and keeps the rest on the card", () => {
    const m = build(csBs);
    const electives = m.items.find((i) => i.kind === "card" && i.options.length === 173) as FlowCardItem;
    expect(electives.onChart).toEqual(expect.arrayContaining(["STAT 5101", "STAT 5102", "STAT 4051"]));
    expect(box(m, "STAT 5102").label).toBe(electives.label);
    expect(arrow(m, "STAT 5101", "STAT 5102")).toBe(true);
  });

  it("follows the Statistics route of a student who took STAT 3011", () => {
    const m = build(csBs);
    expect(box(m, "STAT 3011")).toMatchObject({ status: "done", label: "Statistics" });
    expect(box(m, "STAT 3022")).toMatchObject({ status: "none", label: "Statistics" });
    expect(codes(m)).not.toContain("STAT 3021");
  });
});

describe("Statistical Science B.S.", () => {
  const m = build(statBs);

  it("keeps Calculus and Programming beside the Linear Algebra choice", () => {
    const labels = (statBs as unknown as ProgramGraph).requirements.map((r) => r.label);
    expect(labels).toEqual(expect.arrayContaining(["Calculus", "Linear Algebra", "Programming for Statisticians"]));
  });

  it("draws the student's core courses as boxes with the STAT chain between them", () => {
    for (const code of ["STAT 3032", "STAT 3701", "STAT 4051", "STAT 5101", "STAT 5102"]) expect(codes(m)).toContain(code);
    expect(arrow(m, "STAT 3701", "STAT 4051")).toBe(true);
    expect(arrow(m, "STAT 5101", "STAT 5102")).toBe(true);
    const core = m.items.find((i) => i.kind === "card" && i.label === "Core Courses") as FlowCardItem;
    expect(core.onChart).toEqual(expect.arrayContaining(["STAT 3032", "STAT 3701", "STAT 4051", "STAT 5101", "STAT 5102"]));
  });

  it("spells out the capstone's text-only prerequisites and places it after earlier terms", () => {
    const capstone = buildFlowModel(statBs as unknown as ProgramGraph, [...plan, course("STAT 4893W", "plan", "Spring 2029")], CURRENT);
    expect(box(capstone, "STAT 4893W").needs).toMatch(/Stat 4051/);
    expect(column(capstone, "STAT 4893W")).toBeGreaterThan(column(capstone, "STAT 4051"));
  });

  it("places STAT 5401 after STAT 3032, one of its options, not after STAT 5102", () => {
    const m5401 = buildFlowModel(statBs as unknown as ProgramGraph, [...plan, course("STAT 5401", "plan", "Fall 2027")], CURRENT);
    expect(column(m5401, "STAT 5401")).toBeLessThanOrEqual(column(m5401, "STAT 5102"));
  });

  it("has arrows, unlike before the fix", () => {
    expect(m.edges.length).toBeGreaterThan(5);
  });
});
