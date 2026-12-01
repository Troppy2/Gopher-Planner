import type { Course, ProgramGraph, RequirementConstraint, RequirementSlot, TermId } from "@/api/types";

/** Where the student stands on one course. "none" means not taken and not in the plan. */
export type FlowStatus = "done" | "prog" | "plan" | "none";

export interface OptionState {
  code: string;
  status: FlowStatus;
  term: TermId | null;
}

interface ItemBase {
  /** The requirement slot id, stable across renders. */
  id: string;
  groupId: string;
  /** Position of the requirement in the program, used to break ordering ties. */
  order: number;
  alternatives?: RequirementSlot["alternatives"];
}

/** A requirement drawn as one course: it has one option, or the student already chose one. */
export interface FlowCourseItem extends ItemBase {
  kind: "course";
  code: string;
  title: string | null;
  label: string | null;
  status: FlowStatus;
  term: TermId | null;
  /** Other courses that would satisfy the same requirement. Honors twins are not listed. */
  otherOptions: string[];
}

/** A requirement drawn as a collapsible card listing its course options. */
export interface FlowCardItem extends ItemBase {
  kind: "card";
  label: string;
  /** Short rule lines for the card header, such as "Choose 1" or "23 credits". */
  rules: string[];
  options: OptionState[];
  /** Options the student has completed, is taking or has planned. */
  picked: OptionState[];
  /** The requirement is met by exactly one course from the list. */
  singlePick: boolean;
}

export type FlowItem = FlowCourseItem | FlowCardItem;

export interface FlowEdge {
  source: string;
  target: string;
  /** One of several prerequisites that each satisfy the target on their own. */
  alternative: boolean;
  /** May be taken in the same term, so the target need not sit further right. */
  concurrent: boolean;
}

export interface FlowModel {
  items: FlowItem[];
  edges: FlowEdge[];
}

const RANK: Record<FlowStatus, number> = { done: 3, prog: 2, plan: 1, none: 0 };

/** "CSCI 1133H" -> "CSCI 1133": an honors section counts as the same course on the chart. */
export const baseCode = (code: string) => code.replace(/(\d{4}[A-Z]?)H$/, "$1");

/** The student's status for every course in their plan, keeping the most advanced one. */
export function statusIndex(courses: Course[]) {
  const out = new Map<string, OptionState>();
  for (const c of courses) {
    const status: FlowStatus = c.status === "done" || c.status === "prog" || c.status === "plan" ? c.status : "none";
    const prev = out.get(c.code);
    if (!prev || RANK[status] > RANK[prev.status]) out.set(c.code, { code: c.code, status, term: status === "none" ? null : c.term });
  }
  return out;
}

/** Met by exactly one course: one course set (or none) with at least one and at most one course. */
export function isSinglePick(constraints: RequirementConstraint[]) {
  const sets = new Set(constraints.map((c) => c.courseSet ?? ""));
  const counts = constraints.filter((c) => c.type === "count");
  return sets.size <= 1 && counts.some((c) => c.minCourses === 1) && counts.some((c) => c.maxCourses === 1);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function shortRule(c: RequirementConstraint) {
  if (c.type === "credits") {
    if (c.minCredits != null && c.maxCredits != null) return `${c.minCredits} to ${c.maxCredits} credits`;
    if (c.minCredits != null) return plural(c.minCredits, "credit");
    return `At most ${plural(c.maxCredits ?? 0, "credit")}`;
  }
  if (c.minCourses != null && c.maxCourses != null) {
    return c.minCourses === c.maxCourses ? `Choose ${c.minCourses}` : `Choose ${c.minCourses} to ${c.maxCourses}`;
  }
  if (c.minCourses != null) return `Choose at least ${c.minCourses}`;
  return `At most ${plural(c.maxCourses ?? 0, "course")}`;
}

/** Header lines for a card. The first rule is shortened; later ones keep their sourced labels. */
export function ruleLines(constraints: RequirementConstraint[], singlePick: boolean) {
  if (singlePick) return ["Choose 1"];
  return constraints.map((c, i) => (i > 0 && c.label ? c.label : shortRule(c)));
}

/**
 * Combine a program graph with the student's plan into chart items and edges between them.
 *
 * Each requirement becomes one item. A required course, a choice the student has already
 * made, or a choice between honors twins is drawn as a course; any other choice is a card.
 * Prerequisite edges are mapped from course codes onto those items. Cards that need several
 * courses (electives) take no edges, because linking every option would bury the chart.
 */
export function buildFlowModel(graph: ProgramGraph, courses: Course[]): FlowModel {
  const status = statusIndex(courses);
  const titles = new Map(graph.nodes.map((n) => [n.code, n.title]));
  const stateOf = (code: string): OptionState => status.get(code) ?? status.get(baseCode(code)) ?? { code, status: "none", term: null };
  const items: FlowItem[] = [];
  const owner = new Map<string, string>();
  const claim = (code: string, id: string) => {
    if (!owner.has(code)) owner.set(code, id);
    if (!owner.has(baseCode(code))) owner.set(baseCode(code), id);
  };
  const courseItems = new Set<string>();

  graph.requirements.forEach((slot, order) => {
    const base = { id: slot.id, groupId: slot.groupId, order, ...(slot.alternatives ? { alternatives: slot.alternatives } : {}) };
    const single = slot.kind === "course" || isSinglePick(slot.constraints);
    const options = slot.options.map((code) => ({ ...stateOf(code), code }));
    const picked = options.filter((o) => o.status !== "none").sort((a, b) => RANK[b.status] - RANK[a.status]);
    const distinct = [...new Set(slot.options.map(baseCode))];

    if (single && (picked.length > 0 || distinct.length === 1)) {
      const chosen = picked[0] ?? options.find((o) => o.code === baseCode(o.code)) ?? options[0];
      if (courseItems.has(baseCode(chosen.code))) return;
      courseItems.add(baseCode(chosen.code));
      items.push({
        ...base,
        kind: "course",
        code: chosen.code,
        title: titles.get(chosen.code) ?? titles.get(baseCode(chosen.code)) ?? null,
        label: slot.label,
        status: chosen.status,
        term: chosen.term,
        otherOptions: distinct.filter((code) => code !== baseCode(chosen.code)),
      });
      for (const code of slot.options) claim(code, slot.id);
      return;
    }
    items.push({
      ...base,
      kind: "card",
      label: slot.label ?? slot.groupLabel,
      rules: ruleLines(slot.constraints, single),
      options,
      picked,
      singlePick: single,
    });
    if (single) for (const code of slot.options) claim(code, slot.id);
  });

  const lookup = (code: string) => owner.get(code) ?? owner.get(baseCode(code));
  const edges = new Map<string, FlowEdge>();
  for (const e of graph.edges) {
    const source = lookup(e.source);
    const target = lookup(e.target);
    if (!source || !target || source === target) continue;
    const key = `${source}->${target}`;
    const prev = edges.get(key);
    const concurrent = !!e.concurrent;
    // Required outright through any merged course is not optional, and must-come-first anywhere
    // is not concurrent.
    edges.set(key, {
      source,
      target,
      alternative: prev ? prev.alternative && e.alternative : e.alternative,
      concurrent: prev ? prev.concurrent && concurrent : concurrent,
    });
  }
  return { items, edges: [...edges.values()] };
}
