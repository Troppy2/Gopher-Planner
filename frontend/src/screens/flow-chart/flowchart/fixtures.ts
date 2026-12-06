import type { Course, ProgramGraph, RequirementSlot } from "@/api/types";

const one = [{ type: "count" as const, courseSet: "s", minCourses: 1 }, { type: "count" as const, courseSet: "s", maxCourses: 1 }];
const slot = (id: string, options: string[], extra: Partial<RequirementSlot> = {}): RequirementSlot => ({
  id, groupId: "core", groupLabel: "Core", category: "Major core", label: id, kind: options.length === 1 ? "course" : "choice",
  options, constraints: options.length === 1 ? [] : one, ...extra,
});

/** A small CS-like program: two programming chains, a math chain, and an elective list. */
export const graph: ProgramGraph = {
  program: { id: "cs", name: "CS", catalogTerm: "Fall 2026", reviewed: true },
  nodes: ["CSCI 1133", "CSCI 1133H", "CSCI 1933", "CSCI 2021", "CSCI 4061", "CSCI 2011", "CSCI 4041",
    "MATH 1271", "MATH 1371", "MATH 1272", "CSCI 5521", "CSCI 5801"].map((code) => ({
    code, title: `${code} title`, minimumCredits: 4, maximumCredits: 4, groups: [], prerequisiteState: "tree", outsidePrerequisites: [],
  })),
  edges: [
    { source: "CSCI 1133", target: "CSCI 1933", alternative: true },
    { source: "CSCI 1133H", target: "CSCI 1933", alternative: true },
    { source: "CSCI 1933", target: "CSCI 2021", alternative: false },
    { source: "CSCI 2021", target: "CSCI 4061", alternative: false },
    { source: "CSCI 2011", target: "CSCI 4041", alternative: false },
    { source: "CSCI 1933", target: "CSCI 4041", alternative: false },
    { source: "MATH 1271", target: "MATH 1272", alternative: true },
    { source: "MATH 1371", target: "MATH 1272", alternative: true },
    { source: "CSCI 4041", target: "CSCI 5521", alternative: false },
  ],
  requirements: [
    slot("intro", ["CSCI 1133", "CSCI 1133H"], { constraints: [{ type: "count", minCourses: 1, maxCourses: 1 }] }),
    slot("calc1", ["MATH 1271", "MATH 1371"]),
    slot("calc2", ["MATH 1272"]),
    slot("data", ["CSCI 1933"]),
    slot("discrete", ["CSCI 2011"]),
    slot("arch", ["CSCI 2021"]),
    slot("algo", ["CSCI 4041"]),
    slot("os", ["CSCI 4061"]),
    slot("electives", ["CSCI 5521", "CSCI 5801"], {
      label: "Technical electives",
      constraints: [{ type: "credits", courseSet: "tech", minCredits: 23 }, { type: "credits", courseSet: "tech-csci", minCredits: 11, label: "11 of those credits with a CSCI designator" }],
    }),
  ],
};

export const course = (code: string, status: Course["status"], term: string | null = null): Course => ({
  code, title: code, credits: 4, status, requirement: "Major core", offered: [], prereqs: [], concurrent: [], professors: [], term,
});

const c = (code: string, concurrent = false) => ({ type: "course", course_code: code, ...(concurrent ? { concurrent: true } : {}) });
const any = (...requirements: object[]) => ({ type: "any_of", requirements });
const all = (...requirements: object[]) => ({ type: "all_of", requirements });
const trees: Record<string, object | null> = {
  "CSCI 1933": all(any(c("CSCI 1133"), c("CSCI 1133H")), any(c("MATH 1271", true), c("MATH 1371", true))),
  "CSCI 2021": c("CSCI 1933"),
  "CSCI 4061": all(any(c("CSCI 2021"), c("EE 2361")), { type: "condition", text: "CS upper division" }),
  "CSCI 4041": all(c("CSCI 2011"), c("CSCI 1933")),
  "MATH 1272": any(c("MATH 1271"), c("MATH 1371")),
  "CSCI 5521": all(c("CSCI 4041"), c("CSCI 1933")),
  "CSCI 5801": { type: "condition", text: "Registration requires: CSci 3081W or grad student" },
};

/** The same program with full prerequisite trees, as the API sends them now. */
export const treeGraph: ProgramGraph = {
  ...graph,
  nodes: graph.nodes.map((n) => ({ ...n, prerequisites: (trees[n.code] ?? null) as ProgramGraph["nodes"][number]["prerequisites"] })),
};
