import type { Course, PrerequisiteExpression, ProgramGraph, RequirementConstraint, RequirementSlot, RouteStep, TermId } from "@/api/types";

/** Where the student stands on one course. "none" means not taken and not in the plan. */
export type FlowStatus = "done" | "prog" | "plan" | "none";

export interface OptionState {
  code: string;
  status: FlowStatus;
  term: TermId | null;
  /** Registered for a later term (APAS "FT"). The API calls it in progress; the chart draws it as planned. */
  registered?: boolean;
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
  /** Registered for a later term; drawn as planned with a "Registered" line. */
  registered?: boolean;
  /** Other courses that would satisfy the same requirement. Honors twins are not listed. */
  otherOptions: string[];
  /** Catalog prerequisite text that cannot be drawn as arrows, for a course not taken yet. */
  needs?: string;
}

/** A requirement drawn as a collapsible card listing its course options. */
export interface FlowCardItem extends ItemBase {
  kind: "card";
  label: string;
  /** Short rule lines for the card header, such as "Choose 1" or "23 credits". */
  rules: string[];
  /** Every rule in its official wording, for the hover text. */
  details: string[];
  options: OptionState[];
  /** Options the student has completed, is taking or has planned. */
  picked: OptionState[];
  /** The requirement is met by exactly one course from the list. */
  singlePick: boolean;
  /** Catalog prerequisite text for picked options whose prerequisites cannot be drawn as arrows. */
  notes: Record<string, string>;
  /** Course titles of the options, for the full option list. Options without a known title are left out. */
  titles: Record<string, string>;
  /** Picked options drawn as course boxes of their own; the card lists the rest. */
  onChart: string[];
}

export type FlowItem = FlowCourseItem | FlowCardItem;

export interface FlowEdge {
  source: string;
  target: string;
  /** One of several prerequisites that each satisfy the target on their own. */
  alternative: boolean;
  /** May be taken in the same term, so the target need not sit further right. */
  concurrent: boolean;
  /** Set when the target is a multi-course card: the picked option this prerequisite is for. */
  targetOption?: string;
  /**
   * For an alternative: which "one of these" group of the target's prerequisites it belongs to.
   * One course from the group is enough, so the layout places the target after one of them.
   */
  choice?: string;
}

export interface FlowModel {
  items: FlowItem[];
  edges: FlowEdge[];
}

const RANK: Record<FlowStatus, number> = { done: 3, prog: 2, plan: 1, none: 0 };

/** "CSCI 1133H" -> "CSCI 1133": an honors section counts as the same course on the chart. */
export const baseCode = (code: string) => code.replace(/(\d{4}[A-Z]?)H$/, "$1");

/**
 * Within one requirement, options that share a catalog number under different subjects are
 * cross-listings of one course (CSCI 4041 and MADR 4041), so they are drawn as one box.
 */
const sameCourseKey = (code: string) => baseCode(code).split(" ").pop() ?? code;

/**
 * The student's status for every course in their plan, keeping the most advanced one.
 * The API marks a course registered for a later term (APAS "FT") as in progress with that
 * term; only the current term is really in progress, so the rest count as planned.
 */
export function statusIndex(courses: Course[], currentTerm: TermId | null = null) {
  const out = new Map<string, OptionState>();
  for (const c of courses) {
    let status: FlowStatus = c.status === "done" || c.status === "prog" || c.status === "plan" ? c.status : "none";
    const registered = status === "prog" && !!currentTerm && !!c.term && c.term !== currentTerm;
    if (registered) status = "plan";
    const prev = out.get(c.code);
    if (!prev || RANK[status] > RANK[prev.status]) {
      out.set(c.code, { code: c.code, status, term: status === "none" ? null : c.term, ...(registered ? { registered } : {}) });
    }
  }
  return out;
}

/** Met by exactly one course: one course set (or none) with at least one and at most one course. */
export function isSinglePick(constraints: RequirementConstraint[]) {
  const sets = new Set(constraints.map((c) => c.courseSet ?? ""));
  const counts = constraints.filter((c) => c.type === "count");
  return sets.size <= 1 && counts.some((c) => c.minCourses === 1) && counts.some((c) => c.maxCourses === 1);
}

const routeKey = (s: RouteStep) => `${s.group}#${s.route}`;

/**
 * Keep one route per choice of routes ("Linear Algebra: CSCI 2033, or MATH 2243 + 4242"):
 * the route with the most courses the student has taken, is taking or has planned, then the
 * catalog's preferred one, then the first. Slots outside any choice are always kept.
 */
export function chooseRoutes(slots: RequirementSlot[], isPicked: (code: string) => boolean) {
  const score = new Map<string, number>();
  const steps = new Map<string, RouteStep[]>();
  for (const slot of slots) {
    const picked = slot.options.filter(isPicked).length;
    for (const step of slot.routes ?? []) {
      score.set(routeKey(step), (score.get(routeKey(step)) ?? 0) + picked);
      if (!steps.has(step.group)) steps.set(step.group, []);
      if (!steps.get(step.group)!.some((s) => s.route === step.route)) steps.get(step.group)!.push(step);
    }
  }
  const chosen = new Map<string, number>();
  for (const [group, routes] of steps) {
    const best = [...routes].sort((a, b) =>
      (score.get(routeKey(b)) ?? 0) - (score.get(routeKey(a)) ?? 0) || Number(b.preferred) - Number(a.preferred) || a.route - b.route)[0];
    chosen.set(group, best.route);
  }
  return slots.filter((slot) => (slot.routes ?? []).every((step) => chosen.get(step.group) === step.route));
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

/**
 * Header lines for a card: the main rule from its numbers, then each further rule's generated
 * summary ("11 credits must be CSCI"). "At most" caps stay out of the header; see ruleDetails.
 */
export function ruleLines(constraints: RequirementConstraint[], singlePick: boolean, match?: "any") {
  if (singlePick) return ["Choose 1"];
  if (match === "any") return [oneOf(constraints), ...routeLines(constraints)];
  return constraints.flatMap((c, i) => (i === 0 ? [shortRule(c)] : c.cap ? [] : [c.summary ?? c.label ?? shortRule(c)]));
}

// The first line is all a closed card shows, so it says how many routes there are.
const oneOf = (constraints: RequirementConstraint[]) => `Choose 1 of ${constraints.length} routes`;
// Route labels are "Option 1", "Option 2"; the generated summary says what each route needs.
const routeLines = (constraints: RequirementConstraint[]) => constraints.map((c) => c.summary ?? shortRule(c));

/** Every rule in its official wording, for the hover text. */
export function ruleDetails(constraints: RequirementConstraint[], match?: "any") {
  if (match === "any") return [oneOf(constraints), ...routeLines(constraints)];
  return constraints.map((c) => c.label ?? c.summary ?? shortRule(c));
}

/**
 * Combine a program graph with the student's plan into chart items and edges between them.
 *
 * Each requirement becomes one item. A required course, a choice the student has already
 * made, or a choice between honors twins is drawn as a course; any other choice is a card.
 * Prerequisite edges are mapped from course codes onto those items. Cards that need several
 * courses (electives) take no edges, because linking every option would bury the chart; the
 * options the student has taken, is taking or has planned are drawn as course boxes of their
 * own (unless already on the chart), so the student's own path keeps its arrows.
 */
export function buildFlowModel(graph: ProgramGraph, courses: Course[], currentTerm: TermId | null = null): FlowModel {
  const status = statusIndex(courses, currentTerm);
  const titles = new Map(graph.nodes.map((n) => [n.code, n.title]));
  const titleOf = (code: string) => titles.get(code) ?? titles.get(baseCode(code)) ?? null;
  const stateOf = (code: string): OptionState => status.get(code) ?? status.get(baseCode(code)) ?? { code, status: "none", term: null };
  const items: FlowItem[] = [];
  const owner = new Map<string, string>();
  const claim = (code: string, id: string) => {
    if (!owner.has(code)) owner.set(code, id);
    if (!owner.has(baseCode(code))) owner.set(baseCode(code), id);
  };
  const courseItems = new Set<string>();
  const picks: { card: FlowCardItem; option: OptionState; label: string | null }[] = [];

  const onRoute = new Set(chooseRoutes(graph.requirements, (code) => stateOf(code).status !== "none"));
  graph.requirements.forEach((slot, order) => {
    if (!onRoute.has(slot)) return;
    const base = { id: slot.id, groupId: slot.groupId, order, ...(slot.alternatives ? { alternatives: slot.alternatives } : {}) };
    const single = slot.kind === "course" || isSinglePick(slot.constraints);
    const options = slot.options.map((code) => ({ ...stateOf(code), code }));
    const picked = options.filter((o) => o.status !== "none").sort((a, b) => RANK[b.status] - RANK[a.status]);
    const keys = new Map<string, string>();
    for (const code of slot.options) if (!keys.has(sameCourseKey(code))) keys.set(sameCourseKey(code), baseCode(code));
    const distinct = [...keys.values()];

    if (single && (picked.length > 0 || distinct.length === 1)) {
      const chosen = picked[0] ?? options.find((o) => o.code === baseCode(o.code)) ?? options[0];
      if (courseItems.has(baseCode(chosen.code))) return;
      courseItems.add(baseCode(chosen.code));
      items.push({
        ...base,
        kind: "course",
        code: chosen.code,
        title: titleOf(chosen.code),
        // A course inside a route ("STAT 3011, then STAT 3022") may have no label of its own.
        label: slot.label ?? slot.alternatives?.requirement ?? null,
        status: chosen.status,
        term: chosen.term,
        ...(chosen.registered ? { registered: true } : {}),
        otherOptions: distinct.filter((code) => sameCourseKey(code) !== sameCourseKey(chosen.code)),
      });
      for (const code of slot.options) claim(code, slot.id);
      return;
    }
    const card: FlowCardItem = {
      ...base,
      kind: "card",
      label: slot.label ?? slot.groupLabel,
      rules: ruleLines(slot.constraints, single, slot.match),
      details: ruleDetails(slot.constraints, slot.match),
      options,
      picked,
      singlePick: single,
      notes: {},
      titles: Object.fromEntries(options.flatMap((o) => {
        const title = titleOf(o.code);
        return title ? [[o.code, title]] : [];
      })),
      onChart: [],
    };
    items.push(card);
    if (single) for (const code of slot.options) claim(code, slot.id);
    else for (const option of picked) picks.push({ card, option, label: card.label });
  });

  // Picked options of multi-course cards, after every required course has its box, so a course
  // that is also required elsewhere keeps that box and its label.
  for (const { card, option, label } of picks) {
    card.onChart.push(option.code);
    if (courseItems.has(baseCode(option.code))) continue;
    courseItems.add(baseCode(option.code));
    const id = `${card.id}/${option.code}`;
    items.push({
      id, groupId: card.groupId, order: card.order, kind: "course", code: option.code, title: titleOf(option.code), label,
      status: option.status, term: option.term, ...(option.registered ? { registered: true } : {}), otherOptions: [],
    });
    claim(option.code, id);
  }

  const lookup = (code: string) => owner.get(code) ?? owner.get(baseCode(code));
  const nodes = new Map(graph.nodes.map((n) => [n.code, n]));
  const hasTrees = graph.nodes.some((n) => "prerequisites" in n);
  const edges = new Map<string, FlowEdge>();
  const put = (e: FlowEdge) => {
    const key = `${e.source}->${e.target}#${e.targetOption ?? ""}`;
    const prev = edges.get(key);
    // Required through any path is not optional; must-come-first anywhere is not concurrent.
    if (!prev) return void edges.set(key, e);
    const alternative = prev.alternative && e.alternative;
    const choice = alternative ? prev.choice ?? e.choice : undefined;
    const merged: FlowEdge = { ...e, alternative, concurrent: prev.concurrent && e.concurrent };
    if (choice) merged.choice = choice;
    else delete merged.choice;
    edges.set(key, merged);
  };

  if (!hasTrees) {
    // Older API without trees: fall back to the flat edge list.
    for (const e of graph.edges) {
      const source = lookup(e.source);
      const target = lookup(e.target);
      if (source && target && source !== target) put({ source, target, alternative: e.alternative, concurrent: !!e.concurrent });
    }
    return { items, edges: [...edges.values()] };
  }

  const linksOf = (code: string) => {
    const tree = nodes.get(code)?.prerequisites ?? nodes.get(baseCode(code))?.prerequisites ?? null;
    return tree ? itemLinks(tree, lookup) ?? [] : [];
  };
  const multiCards: FlowCardItem[] = [];
  for (const item of items) {
    if (item.kind === "course") {
      for (const l of linksOf(item.code)) {
        if (l.item === item.id) continue;
        put({ source: l.item, target: item.id, alternative: l.alternative, concurrent: l.concurrent, ...(l.choice ? { choice: `${item.id}@${l.choice}` } : {}) });
      }
    } else if (item.singlePick) {
      // A choice still open: a prerequisite is required only if every option requires it.
      const perOption = item.options.map((o) => new Map(linksOf(o.code).map((l) => [l.item, l])));
      const sources = new Set(perOption.flatMap((m) => [...m.keys()]));
      for (const source of sources) {
        if (source === item.id) continue;
        const all = perOption.map((m) => m.get(source));
        put({
          source,
          target: item.id,
          alternative: !all.every((l) => l && !l.alternative),
          concurrent: all.every((l) => !l || l.concurrent),
        });
      }
    } else {
      multiCards.push(item);
    }
  }

  // Courses not taken yet whose prerequisites are only catalog text (no course on the chart
  // to draw an arrow from): the text goes in the box's hover text.
  for (const item of items) {
    if (item.kind !== "course" || (item.status !== "plan" && item.status !== "none")) continue;
    if (linksOf(item.code).some((l) => l.item !== item.id)) continue;
    const text = conditionText(nodes.get(item.code)?.prerequisites ?? nodes.get(baseCode(item.code))?.prerequisites ?? null);
    if (text) item.needs = text;
  }
  // The same text for picked options, for the option drawer.
  for (const card of multiCards) {
    for (const o of card.picked) {
      if (linksOf(o.code).some((l) => l.item !== card.id)) continue;
      const text = conditionText(nodes.get(o.code)?.prerequisites ?? null);
      if (text) card.notes[o.code] = text;
    }
  }
  return { items, edges: [...edges.values()] };
}

interface Link {
  item: string;
  alternative: boolean;
  concurrent: boolean;
  /** Position of the "one of" group in the tree, for alternatives. */
  choice?: string;
}

/**
 * Prerequisite links from a course's tree, at the level of chart items. `null` means the part
 * cannot be drawn (a course not on this chart, or free text). A "one of" group whose options
 * all land on the same item (MATH 1271 or MATH 1371 under Calculus I) is a required link to
 * that item; otherwise each of its links is marked as one of several options.
 */
export function itemLinks(expr: PrerequisiteExpression, lookup: (code: string) => string | undefined, path = "0"): Link[] | null {
  if (expr.type === "course") {
    const code = (expr as { course_code?: string }).course_code;
    const item = code ? lookup(code) : undefined;
    return item ? [{ item, alternative: false, concurrent: !!(expr as { concurrent?: boolean }).concurrent }] : null;
  }
  const children = ((expr as { requirements?: PrerequisiteExpression[] }).requirements ?? []).map((c, i) => itemLinks(c, lookup, `${path}.${i}`));
  if (expr.type === "all_of") {
    const known = children.filter((c): c is Link[] => c !== null);
    return known.length ? known.flat() : null;
  }
  if (expr.type === "any_of") {
    const known = children.filter((c): c is Link[] => c !== null);
    if (!known.length) return null;
    const flat = known.flat();
    const one = new Set(flat.map((l) => l.item));
    const merged = children.every((c) => c !== null && c.length > 0) && one.size === 1;
    if (merged) {
      const alternative = flat.some((l) => l.alternative);
      return [{ item: flat[0].item, alternative, concurrent: flat.every((l) => l.concurrent), ...(alternative ? { choice: flat.find((l) => l.choice)?.choice ?? path } : {}) }];
    }
    // Every link under a "one of" is one of this group's options, nested groups included.
    return flat.map((l) => ({ ...l, alternative: true, choice: path }));
  }
  return null;
}

/** Free-text conditions in a tree, without the catalog's "Registration requires:" prefix. */
export function conditionText(expr: PrerequisiteExpression | null): string | null {
  if (!expr) return null;
  const out: string[] = [];
  const walk = (e: PrerequisiteExpression) => {
    if (e.type === "condition" && typeof (e as { text?: unknown }).text === "string") out.push((e as { text: string }).text);
    for (const c of (e as { requirements?: PrerequisiteExpression[] }).requirements ?? []) walk(c);
  };
  walk(expr);
  const text = out.join("; ").replace(/^Registration requires:\s*/i, "").trim();
  return text || null;
}
