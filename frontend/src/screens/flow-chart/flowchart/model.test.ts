import type { ProgramGraph, RequirementConstraint, RequirementSlot } from "@/api/types";
import { describe, expect, it } from "vitest";
import { baseCode, buildFlowModel, chooseRoutes, conditionText, isSinglePick, itemLinks, ruleDetails, ruleLines } from "./model";
import type { FlowCardItem, FlowCourseItem } from "./model";
import { course, graph, treeGraph } from "./fixtures";

const byId = (items: ReturnType<typeof buildFlowModel>["items"]) => new Map(items.map((i) => [i.id, i]));

describe("buildFlowModel", () => {
  it("draws honors twins as one course and unmade choices as cards", () => {
    const items = byId(buildFlowModel(graph, []).items);
    const intro = items.get("intro") as FlowCourseItem;
    expect(intro.kind).toBe("course");
    expect(intro.code).toBe("CSCI 1133");
    expect(intro.otherOptions).toEqual([]);
    expect(intro.status).toBe("none");
    const calc = items.get("calc1") as FlowCardItem;
    expect(calc.kind).toBe("card");
    expect(calc.singlePick).toBe(true);
    expect(calc.rules).toEqual(["Choose 1"]);
  });

  it("shows the course a student chose, with the other options named", () => {
    const items = byId(buildFlowModel(graph, [course("MATH 1371", "done", "Fall 2025"), course("CSCI 1133H", "prog", "Fall 2026")]).items);
    const calc = items.get("calc1") as FlowCourseItem;
    expect([calc.kind, calc.code, calc.status, calc.otherOptions]).toEqual(["course", "MATH 1371", "done", ["MATH 1271"]]);
    const intro = items.get("intro") as FlowCourseItem;
    expect([intro.code, intro.status, intro.term]).toEqual(["CSCI 1133H", "prog", "Fall 2026"]);
  });

  it("draws cross-listed options of one requirement as one course", () => {
    const g = { ...graph, requirements: [...graph.requirements, {
      id: "pdd", groupId: "core", groupLabel: "Core", category: "Major core", label: "Program Design", kind: "choice" as const,
      options: ["CSCI 3081W", "MADR 3081W"],
      constraints: [{ type: "count" as const, courseSet: "p", minCourses: 1 }, { type: "count" as const, courseSet: "p", maxCourses: 1 }],
    }] };
    const item = byId(buildFlowModel(g, []).items).get("pdd") as FlowCourseItem;
    expect([item.kind, item.code, item.otherOptions]).toEqual(["course", "CSCI 3081W", []]);
    const picked = byId(buildFlowModel(g, [course("MADR 3081W", "plan", "Fall 2027")]).items).get("pdd") as FlowCourseItem;
    expect([picked.code, picked.otherOptions]).toEqual(["MADR 3081W", []]);
  });

  it("keeps the most advanced status when a course appears twice in the plan", () => {
    const items = byId(buildFlowModel(graph, [course("CSCI 2021", "plan", "Spring 2027"), course("CSCI 2021", "done", "Fall 2025")]).items);
    expect((items.get("arch") as FlowCourseItem).status).toBe("done");
  });

  it("draws a course registered for a later term (APAS FT) as planned, not in progress", () => {
    const courses = [
      course("CSCI 2021", "prog", "Fall 2026"),
      course("CSCI 4061", "prog", "Spring 2027"),
      course("CSCI 5521", "prog", "Spring 2027"),
    ];
    const items = byId(buildFlowModel(graph, courses, "Fall 2026").items);
    expect(items.get("arch")).toMatchObject({ status: "prog", term: "Fall 2026" });
    expect((items.get("arch") as FlowCourseItem).registered).toBeUndefined();
    expect(items.get("os")).toMatchObject({ status: "plan", term: "Spring 2027", registered: true });
    expect((items.get("electives") as FlowCardItem).picked).toEqual([{ code: "CSCI 5521", status: "plan", term: "Spring 2027", registered: true }]);
    // Without the current term (older callers), the API status is kept.
    expect(byId(buildFlowModel(graph, courses).items).get("os")).toMatchObject({ status: "prog" });
  });

  it("lists picked electives on the card and gives the card no edges", () => {
    const model = buildFlowModel(graph, [course("CSCI 5521", "plan", "Fall 2027")]);
    const card = byId(model.items).get("electives") as FlowCardItem;
    expect(card.singlePick).toBe(false);
    expect(card.picked).toEqual([{ code: "CSCI 5521", status: "plan", term: "Fall 2027" }]);
    expect(card.rules).toEqual(["23 credits", "11 of those credits with a CSCI designator"]);
    expect(card.details).toEqual(["23 credits", "11 of those credits with a CSCI designator"]);
    expect(model.edges.some((e) => e.target === "electives" || e.source === "electives")).toBe(false);
  });

  it("maps course edges onto items, merging honors twins and choice options", () => {
    const { edges } = buildFlowModel(graph, []);
    expect(edges).toEqual([
      { source: "intro", target: "data", alternative: true, concurrent: false },
      { source: "data", target: "arch", alternative: false, concurrent: false },
      { source: "arch", target: "os", alternative: false, concurrent: false },
      { source: "discrete", target: "algo", alternative: false, concurrent: false },
      { source: "data", target: "algo", alternative: false, concurrent: false },
      { source: "calc1", target: "calc2", alternative: true, concurrent: false },
    ]);
  });

  it("keeps an edge concurrent only if every merged course allows the same term", () => {
    const g = { ...graph, edges: [
      { source: "MATH 1271", target: "CSCI 1933", alternative: true, concurrent: true },
      { source: "MATH 1371", target: "CSCI 1933", alternative: true, concurrent: true },
      { source: "CSCI 1133", target: "CSCI 1933", alternative: false, concurrent: true },
      { source: "CSCI 1133H", target: "CSCI 1933", alternative: false },
    ] };
    expect(buildFlowModel(g, []).edges).toEqual([
      { source: "calc1", target: "data", alternative: true, concurrent: true },
      { source: "intro", target: "data", alternative: false, concurrent: false },
    ]);
  });

  it("does not draw the same course twice when two requirements list it", () => {
    const dup = { ...graph, requirements: [...graph.requirements, { ...graph.requirements[5], id: "arch-again" }] };
    const items = buildFlowModel(dup, []).items;
    expect(items.filter((i) => i.kind === "course" && i.code === "CSCI 2021")).toHaveLength(1);
  });
});

describe("rules", () => {
  it("recognizes a single pick only on one course set", () => {
    expect(isSinglePick([{ type: "count", courseSet: "a", minCourses: 1 }, { type: "count", courseSet: "a", maxCourses: 1 }])).toBe(true);
    expect(isSinglePick([{ type: "count", courseSet: "a", minCourses: 1 }, { type: "count", courseSet: "b", maxCourses: 1 }])).toBe(false);
    expect(isSinglePick([{ type: "credits", courseSet: "a", minCredits: 23 }])).toBe(false);
  });

  it("uses generated summaries after the main rule and keeps caps out of the header", () => {
    const rules: RequirementConstraint[] = [
      { type: "credits", minCredits: 23, label: "23 credits of technical electives" },
      { type: "credits", minCredits: 11, label: "11 of those credits with a CSCI designator", summary: "11 credits must be CSCI" },
      { type: "count", maxCourses: 2, label: "At most 2 GDES and PDES courses", summary: "At most 2 GDES and PDES courses", cap: true },
    ];
    expect(ruleLines(rules, false)).toEqual(["23 credits", "11 credits must be CSCI"]);
    expect(ruleDetails(rules)).toEqual(["23 credits of technical electives", "11 of those credits with a CSCI designator", "At most 2 GDES and PDES courses"]);
  });

  it("lists each route of an any-of rule as an alternative", () => {
    const routes: RequirementConstraint[] = [
      { type: "credits", minCredits: 4, label: "Option 1", summary: "4 credits from MATH 2142, CSCI 2033" },
      { type: "credits", minCredits: 8, label: "Option 2", summary: "8 credits from MATH 2243, MATH 4242" },
    ];
    const lines = ["Choose 1 of 2 routes", "4 credits from MATH 2142, CSCI 2033", "8 credits from MATH 2243, MATH 4242"];
    expect(ruleLines(routes, false, "any")).toEqual(lines);
    expect(ruleDetails(routes, "any")).toEqual(lines);
  });

  it("writes short rule lines", () => {
    expect(ruleLines([{ type: "count", minCourses: 1 }], false)).toEqual(["Choose at least 1"]);
    expect(ruleLines([{ type: "credits", minCredits: 1 }], false)).toEqual(["1 credit"]);
    expect(ruleLines([{ type: "count", maxCourses: 2 }], false)).toEqual(["At most 2 courses"]);
  });

  it("strips the honors suffix only", () => {
    expect(baseCode("CSCI 1133H")).toBe("CSCI 1133");
    expect(baseCode("CSCI 3081W")).toBe("CSCI 3081W");
    expect(baseCode("MATH 1571H")).toBe("MATH 1571");
  });
});

describe("buildFlowModel with prerequisite trees", () => {
  const find = (m: ReturnType<typeof buildFlowModel>, source: string, target: string) =>
    m.edges.filter((e) => e.source === source && e.target === target);

  it("makes a one-of group required when all its options are the same box", () => {
    const m = buildFlowModel(treeGraph, []);
    expect(find(m, "intro", "data")).toEqual([{ source: "intro", target: "data", alternative: false, concurrent: false }]);
    // MATH 1271 or 1371, both under the Calculus I card, taken the same term or before.
    expect(find(m, "calc1", "data")).toEqual([{ source: "calc1", target: "data", alternative: false, concurrent: true }]);
    expect(find(m, "calc1", "calc2")[0].alternative).toBe(false);
  });

  it("keeps a one-of link optional when another option is off the chart", () => {
    const m = buildFlowModel(treeGraph, []);
    expect(find(m, "arch", "os")[0].alternative).toBe(true);
  });

  it("uses the chosen course's own prerequisites", () => {
    const m = buildFlowModel(treeGraph, [course("MATH 1371", "done", "Fall 2025")]);
    expect(find(m, "calc1", "calc2")[0].alternative).toBe(false);
  });

  it("draws a picked elective as its own course box with its own arrows", () => {
    const m = buildFlowModel(treeGraph, [course("CSCI 5521", "plan", "Fall 2027")]);
    const box = m.items.find((i) => i.id === "electives/CSCI 5521") as FlowCourseItem;
    expect(box).toMatchObject({ kind: "course", code: "CSCI 5521", label: "Technical electives", status: "plan", term: "Fall 2027" });
    expect((m.items.find((i) => i.id === "electives") as FlowCardItem).onChart).toEqual(["CSCI 5521"]);
    expect(m.edges.filter((e) => e.target === "electives/CSCI 5521").map((e) => e.source).sort()).toEqual(["algo", "data"]);
    // The card itself takes no arrows.
    expect(m.edges.some((e) => e.target === "electives")).toBe(false);
  });

  it("does not draw a second box for a picked option that already has its own box", () => {
    const g = { ...treeGraph, requirements: treeGraph.requirements.map((r) => (r.id === "electives" ? { ...r, options: [...r.options, "CSCI 2021"] } : r)) };
    const m = buildFlowModel(g, [course("CSCI 2021", "plan", "Spring 2027")]);
    expect(m.items.filter((i) => i.kind === "course" && i.code === "CSCI 2021").map((i) => i.id)).toEqual(["arch"]);
    expect((m.items.find((i) => i.id === "electives") as FlowCardItem).onChart).toEqual(["CSCI 2021"]);
    expect(m.edges.some((e) => e.target === "electives")).toBe(false);
  });

  it("puts text-only prerequisites of a course not taken yet in its hover text", () => {
    const g = { ...treeGraph, requirements: [...treeGraph.requirements.filter((r) => r.id !== "electives"),
      { ...treeGraph.requirements[0], id: "capstone", label: "Capstone", kind: "course" as const, options: ["CSCI 5801"], constraints: [] }] };
    const ahead = buildFlowModel(g, []).items.find((i) => i.id === "capstone") as FlowCourseItem;
    expect(ahead.needs).toBe("CSci 3081W or grad student");
    const done = buildFlowModel(g, [course("CSCI 5801", "done", "Completed")]).items.find((i) => i.id === "capstone") as FlowCourseItem;
    expect(done.needs).toBeUndefined();
  });

  it("labels a course inside a route with the requirement when it has no label of its own", () => {
    const g = { ...treeGraph, requirements: [{ ...treeGraph.requirements[3], label: null,
      alternatives: { requirement: "Statistics", shown: "Route 2", others: ["Route 1"] } }] };
    expect((buildFlowModel(g, []).items[0] as FlowCourseItem).label).toBe("Statistics");
  });

  it("gives no arrows for electives that are not picked", () => {
    expect(buildFlowModel(treeGraph, []).edges.some((e) => e.target === "electives")).toBe(false);
  });

  it("notes catalog text when a picked elective's prerequisites cannot be drawn", () => {
    const m = buildFlowModel(treeGraph, [course("CSCI 5801", "plan", "Spring 2028")]);
    const card = m.items.find((i) => i.id === "electives") as FlowCardItem;
    expect(card.notes).toEqual({ "CSCI 5801": "CSci 3081W or grad student" });
    expect((m.items.find((i) => i.id === "electives/CSCI 5801") as FlowCourseItem).needs).toBe("CSci 3081W or grad student");
    expect(m.edges.some((e) => e.target === "electives")).toBe(false);
  });

  it("reads condition text without the catalog prefix", () => {
    expect(conditionText({ type: "condition", text: "Registration requires: X" })).toBe("X");
    expect(conditionText(null)).toBeNull();
  });
});

describe("itemLinks choice groups", () => {
  const lookup = (code: string) => ({ "STAT 3032": "a", "STAT 5102": "b", "STAT 4051": "c", "MATH 2243": "d" } as Record<string, string>)[code];
  const c = (course_code: string) => ({ type: "course", course_code }) as never;

  it("marks every option of a \"one of\" group with the same group", () => {
    const links = itemLinks({ type: "all_of", requirements: [c("MATH 2243"), { type: "any_of", requirements: [c("STAT 3032"), c("STAT 5102"), c("STAT 9999")] }] } as never, lookup)!;
    expect(links).toEqual([
      { item: "d", alternative: false, concurrent: false },
      { item: "a", alternative: true, concurrent: false, choice: "0.1" },
      { item: "b", alternative: true, concurrent: false, choice: "0.1" },
    ]);
  });

  it("gives two separate groups different ids", () => {
    const links = itemLinks({ type: "all_of", requirements: [
      { type: "any_of", requirements: [c("STAT 3032"), c("STAT 5102")] },
      { type: "any_of", requirements: [c("STAT 4051"), c("MATH 2243")] },
    ] } as never, lookup)!;
    expect(new Set(links.map((l) => l.choice))).toEqual(new Set(["0.0", "0.1"]));
  });
});

describe("routes", () => {
  // CS BA "Linear Algebra": CSCI 2033 or MATH 2142 (preferred), or one of MATH 2243/2373 plus MATH 4242.
  const step = (route: number, preferred = false) => ({ group: "la", route, preferred });
  const la = (id: string, options: string[], route: number, preferred = false): RequirementSlot => ({
    id, groupId: "core", groupLabel: "Core", category: "Major core", label: "Linear Algebra", kind: options.length === 1 ? "course" : "choice",
    options, constraints: options.length === 1 ? [] : [{ type: "count", minCourses: 1, maxCourses: 1 }], routes: [step(route, preferred)],
  });
  const slots = [
    la("la-1", ["CSCI 2033", "MATH 2142"], 0, true),
    la("la-3a", ["MATH 2243", "MATH 2373"], 1),
    la("la-3b", ["MATH 4242"], 1),
    { ...graph.requirements[5] },
  ];
  const ids = (kept: RequirementSlot[]) => kept.map((s) => s.id);

  it("keeps the preferred route when the student has started none", () => {
    expect(ids(chooseRoutes(slots, () => false))).toEqual(["la-1", "arch"]);
  });

  it("keeps the route the student is on", () => {
    expect(ids(chooseRoutes(slots, (c) => c === "MATH 2243"))).toEqual(["la-3a", "la-3b", "arch"]);
  });

  it("keeps a nested route only when its outer route is kept", () => {
    const outer = { group: "outer", route: 1, preferred: false };
    const nested: RequirementSlot[] = [
      { ...slots[0], id: "a", routes: [{ group: "outer", route: 0, preferred: true }] },
      { ...slots[1], id: "b1", routes: [outer, { group: "inner", route: 0, preferred: true }] },
      { ...slots[2], id: "b2", routes: [outer, { group: "inner", route: 1, preferred: false }] },
    ];
    expect(ids(chooseRoutes(nested, () => false))).toEqual(["a"]);
    expect(ids(chooseRoutes(nested, (c) => c === "MATH 4242"))).toEqual(["b2"]);
  });

  it("draws the student's route on the chart, with the others named", () => {
    const g: ProgramGraph = { ...graph, requirements: slots.map((s, i) => i < 3 ? { ...s, alternatives: { requirement: "Linear Algebra", shown: `Route ${s.routes![0].route}`, others: ["Other"] } } : s) };
    const items = byId(buildFlowModel(g, [course("MATH 2243", "prog", "Fall 2026")], "Fall 2026").items);
    expect([...items.keys()]).toEqual(["la-3a", "la-3b", "arch"]);
    expect(items.get("la-3a")).toMatchObject({ kind: "course", code: "MATH 2243", status: "prog" });
    expect(items.has("la-1")).toBe(false);
  });
});
