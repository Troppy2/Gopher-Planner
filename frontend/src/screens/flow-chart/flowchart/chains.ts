import type { FlowEdge } from "./model";

export const edgeKey = (e: Pick<FlowEdge, "source" | "target">) => `${e.source}->${e.target}`;

/**
 * Main lines for arrow colors: repeatedly take the longest remaining chain of prerequisite
 * edges, give it the next color, and remove its edges. Chains shorter than `minEdges` stay
 * neutral, as do edges past `maxChains`. Concurrent edges ("may take together") and options of
 * a "one of these" group with several options on the chart are never part of a main line, and
 * edges must point to a higher column; all stay neutral. Ties go to the item earlier in `order` so colors never shuffle between renders.
 */
export function chainColors(
  edges: FlowEdge[],
  col: Map<string, number>,
  order: Map<string, number>,
  maxChains = 4,
  minEdges = 2,
) {
  const result = new Map<string, number>();
  // An option of a "one of these" group with other options on the chart is not a main line.
  const options = new Map<string, number>();
  for (const e of edges) if (e.choice) options.set(e.choice, (options.get(e.choice) ?? 0) + 1);
  let remaining = edges.filter((e) => !e.concurrent && (col.get(e.source) ?? 0) < (col.get(e.target) ?? 0)
    && !(e.choice && (options.get(e.choice) ?? 0) > 1));
  const nodes = [...new Set(remaining.flatMap((e) => [e.source, e.target]))].sort(
    (a, b) => (col.get(a) ?? 0) - (col.get(b) ?? 0) || (order.get(a) ?? 0) - (order.get(b) ?? 0),
  );
  for (let chain = 0; chain < maxChains && remaining.length; chain++) {
    const len = new Map<string, number>();
    const via = new Map<string, FlowEdge>();
    for (const v of nodes) {
      let best = 0;
      for (const e of remaining) {
        if (e.target !== v) continue;
        const cand = (len.get(e.source) ?? 0) + 1;
        const cur = via.get(v);
        if (cand > best || (cand === best && cur && (order.get(e.source) ?? 0) < (order.get(cur.source) ?? 0))) {
          best = cand;
          via.set(v, e);
        }
      }
      len.set(v, best);
    }
    let end: string | null = null;
    for (const v of nodes) if (end === null || (len.get(v) ?? 0) > (len.get(end) ?? 0)) end = v;
    if (end === null || (len.get(end) ?? 0) < minEdges) break;
    const used = new Set<FlowEdge>();
    for (let v: string | undefined = end; v && via.has(v); v = via.get(v)!.source) {
      const e = via.get(v)!;
      used.add(e);
      result.set(edgeKey(e), chain);
    }
    remaining = remaining.filter((e) => !used.has(e));
  }
  return result;
}

/** Every item upstream (prerequisites) and downstream (dependents) of `id`, including itself. */
export function relatedItems(id: string, edges: FlowEdge[]) {
  const out = new Set([id]);
  const walk = (from: string, next: (e: FlowEdge) => [string, string]) => {
    const stack = [from];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const e of edges) {
        const [a, b] = next(e);
        if (a === cur && !out.has(b)) {
          out.add(b);
          stack.push(b);
        }
      }
    }
  };
  walk(id, (e) => [e.target, e.source]);
  walk(id, (e) => [e.source, e.target]);
  return out;
}

/** Every item that needs `id` first, directly or through other courses: what it unlocks. */
export function downstreamItems(id: string, edges: FlowEdge[]) {
  return reach(id, edges, (e) => [e.source, e.target]);
}

/** Every item `id` needs first, directly or through other courses. */
export function upstreamItems(id: string, edges: FlowEdge[]) {
  return reach(id, edges, (e) => [e.target, e.source]);
}

function reach(id: string, edges: FlowEdge[], step: (e: FlowEdge) => [string, string]) {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const e of edges) {
      const [a, b] = step(e);
      if (a === cur && b !== id && !out.has(b)) {
        out.add(b);
        stack.push(b);
      }
    }
  }
  return out;
}
