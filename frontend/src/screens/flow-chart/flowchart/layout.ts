import type { FlowEdge, FlowItem } from "./model";

export interface Size {
  w: number;
  h: number;
}

export interface PlacedItem extends Size {
  id: string;
  col: number;
  x: number;
  y: number;
}

export interface Layout {
  placed: Map<string, PlacedItem>;
  columns: string[][];
  width: number;
  height: number;
}

export interface LayoutOptions {
  colGap: number;
  rowGap: number;
  size: (item: FlowItem) => Size;
}

/** Cards that need several courses sit in their own last column, after every chain. */
const isTail = (item: FlowItem) => item.kind === "card" && !item.singlePick;

const SEASONS: Record<string, number> = { Spring: 0, Summer: 1, Fall: 2 };

/** Sort key of a term ("Fall 2026"); completed courses come before every term. */
function termKey(item: FlowItem): number | null {
  if (item.kind !== "course") return null;
  if (item.status === "done") return -1;
  const m = item.term?.match(/^(Spring|Summer|Fall)\s+(\d{4})$/);
  return m ? Number(m[2]) * 3 + SEASONS[m[1]] : null;
}

/**
 * Longest-path layering: a course with no prerequisites on the chart is in column 0, and
 * every other item sits one column right of its furthest prerequisite. A concurrent
 * prerequisite only keeps the item from sitting left of it. Edges that would close a cycle
 * are ignored so bad data cannot hang the layout.
 *
 * A "one of these" prerequisite group needs only one of its courses, so it counts once: the
 * earliest of the options the student has taken, is taking or has planned, or the earliest
 * option when they have none of them (STAT 5401 needs STAT 3032 or STAT 5102 or ...; a
 * student taking STAT 3032 does not wait for STAT 5102).
 *
 * A course the student has planned or is taking, with no arrow into it (its prerequisites are
 * only catalog text, or outside the program), would otherwise sit in column 0 and look like a
 * first course. It is placed at least one column right of every course in an earlier term
 * (other such courses included), and the columns are worked out again so arrows out of it
 * still point right.
 */
export function assignColumns(items: FlowItem[], edges: FlowEdge[]) {
  const preds = new Map<string, FlowEdge[]>(items.map((i) => [i.id, []]));
  for (const e of edges) preds.get(e.target)?.push(e);
  const byId = new Map(items.map((i) => [i.id, i]));
  const picked = (id: string) => {
    const i = byId.get(id);
    return i?.kind === "course" ? i.status !== "none" : !!i && i.picked.length > 0;
  };
  const layer = (floor: Map<string, number>) => {
    const col = new Map<string, number>();
    const visiting = new Set<string>();
    const visit = (id: string): number => {
      const known = col.get(id);
      if (known != null) return known;
      visiting.add(id);
      let c = floor.get(id) ?? 0;
      const after = (e: FlowEdge) => visit(e.source) + (e.concurrent ? 0 : 1);
      const groups = new Map<string, FlowEdge[]>();
      for (const e of preds.get(id) ?? []) {
        if (visiting.has(e.source) || !preds.has(e.source)) continue;
        if (e.alternative && e.choice) groups.set(e.choice, [...(groups.get(e.choice) ?? []), e]);
        else c = Math.max(c, after(e));
      }
      for (const group of groups.values()) {
        const taken = group.filter((e) => picked(e.source));
        c = Math.max(c, Math.min(...(taken.length ? taken : group).map(after)));
      }
      visiting.delete(id);
      col.set(id, c);
      return c;
    };
    for (const i of body) visit(i.id);
    return col;
  };
  const body = items.filter((i) => !isTail(i));
  let col = layer(new Map());

  const floating = body.filter((i) => i.kind === "course" && i.status !== "done" && termKey(i) != null
    && !(preds.get(i.id) ?? []).some((e) => preds.has(e.source)));
  // Floors only grow, and moving one course can move later ones, so repeat until nothing moves.
  const dated = body.filter((i) => termKey(i) != null);
  for (let round = 0; floating.length && round < body.length; round++) {
    const floor = new Map(floating.map((f) => {
      const earlier = dated.filter((i) => i !== f && termKey(i)! < termKey(f)!).map((i) => col.get(i.id) ?? 0);
      return [f.id, earlier.length ? Math.max(...earlier) + 1 : 0];
    }));
    const next = layer(floor);
    const moved = body.some((i) => next.get(i.id) !== col.get(i.id));
    col = next;
    if (!moved) break;
  }

  const last = Math.max(-1, ...body.map((i) => col.get(i.id) ?? 0));
  for (const i of items) if (isTail(i)) col.set(i.id, last + 1);
  return col;
}

/**
 * Order items inside each column to reduce crossings: start in program order, then sweep
 * left to right placing each item at the mean row of its prerequisites (barycenter), and back
 * right to left using dependents. Items with no edges sink to the bottom of their column.
 */
export function orderColumns(items: FlowItem[], edges: FlowEdge[], col: Map<string, number>, sweeps = 2) {
  const count = Math.max(-1, ...col.values()) + 1;
  const order = new Map(items.map((i) => [i.id, i.order]));
  const columns: string[][] = Array.from({ length: count }, () => []);
  for (const i of [...items].sort((a, b) => a.order - b.order)) columns[col.get(i.id) ?? 0].push(i.id);
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const e of edges) {
    if ((col.get(e.source) ?? 0) >= (col.get(e.target) ?? 0)) continue;
    (preds.get(e.target) ?? preds.set(e.target, []).get(e.target)!).push(e.source);
    (succs.get(e.source) ?? succs.set(e.source, []).get(e.source)!).push(e.target);
  }
  const row = new Map<string, number>();
  const index = () => columns.forEach((ids) => ids.forEach((id, r) => row.set(id, r)));
  const sortBy = (c: number, neighbours: Map<string, string[]>) => {
    const key = new Map(columns[c].map((id) => {
      const n = neighbours.get(id) ?? [];
      return [id, n.length ? n.reduce((s, x) => s + (row.get(x) ?? 0), 0) / n.length : (row.get(id) ?? 0)];
    }));
    columns[c].sort((a, b) => key.get(a)! - key.get(b)! || order.get(a)! - order.get(b)!);
    index();
  };
  index();
  for (let s = 0; s < sweeps; s++) {
    for (let c = 1; c < count; c++) sortBy(c, preds);
    for (let c = count - 2; c >= 0; c--) sortBy(c, succs);
  }
  const linked = (id: string) => preds.has(id) || succs.has(id);
  for (const ids of columns) {
    const stable = [...ids];
    ids.sort((a, b) => Number(linked(b)) - Number(linked(a)) || stable.indexOf(a) - stable.indexOf(b));
  }
  return columns;
}

/** Columns and coordinates. Pure: call again with new sizes when a card opens or closes. */
export function layoutFlow(items: FlowItem[], edges: FlowEdge[], opts: LayoutOptions): Layout {
  const col = assignColumns(items, edges);
  const columns = orderColumns(items, edges, col);
  const byId = new Map(items.map((i) => [i.id, i]));
  const placed = new Map<string, PlacedItem>();
  let x = 0;
  let height = 0;
  columns.forEach((ids, c) => {
    const sizes = ids.map((id) => opts.size(byId.get(id)!));
    const colWidth = Math.max(0, ...sizes.map((s) => s.w));
    let y = 0;
    ids.forEach((id, r) => {
      placed.set(id, { id, col: c, x, y, ...sizes[r] });
      y += sizes[r].h + opts.rowGap;
    });
    height = Math.max(height, y - opts.rowGap);
    x += colWidth + opts.colGap;
  });
  return { placed, columns, width: Math.max(0, x - opts.colGap), height: Math.max(0, height) };
}
