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

/**
 * Longest-path layering: a course with no prerequisites on the chart is in column 0, and
 * every other item sits one column right of its furthest prerequisite. A concurrent
 * prerequisite only keeps the item from sitting left of it. Edges that would close a cycle
 * are ignored so bad data cannot hang the layout.
 */
export function assignColumns(items: FlowItem[], edges: FlowEdge[]) {
  const preds = new Map<string, FlowEdge[]>(items.map((i) => [i.id, []]));
  for (const e of edges) preds.get(e.target)?.push(e);
  const col = new Map<string, number>();
  const visiting = new Set<string>();
  const visit = (id: string): number => {
    const known = col.get(id);
    if (known != null) return known;
    visiting.add(id);
    let c = 0;
    for (const e of preds.get(id) ?? []) {
      if (!visiting.has(e.source) && preds.has(e.source)) c = Math.max(c, visit(e.source) + (e.concurrent ? 0 : 1));
    }
    visiting.delete(id);
    col.set(id, c);
    return c;
  };
  const body = items.filter((i) => !isTail(i));
  for (const i of body) visit(i.id);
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
