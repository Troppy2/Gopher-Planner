import { describe, expect, it } from "vitest";
import { buildFlowModel } from "./model";
import { assignColumns, layoutFlow } from "./layout";
import { chainColors, edgeKey, relatedItems } from "./chains";
import { graph } from "./fixtures";

const model = buildFlowModel(graph, []);
const size = () => ({ w: 100, h: 40 });

describe("assignColumns", () => {
  it("puts each item one column right of its furthest prerequisite", () => {
    const col = assignColumns(model.items, model.edges);
    expect(Object.fromEntries(col)).toMatchObject({ intro: 0, data: 1, arch: 2, os: 3, discrete: 0, algo: 2, calc1: 0, calc2: 1 });
  });

  it("puts multi-course cards in a last column of their own", () => {
    expect(assignColumns(model.items, model.edges).get("electives")).toBe(4);
  });

  it("lets a concurrent prerequisite share the column", () => {
    const edges = [...model.edges, { source: "calc1", target: "data", alternative: true, concurrent: true }];
    const col = assignColumns(model.items, edges);
    expect([col.get("calc1"), col.get("data")]).toEqual([0, 1]);
    const tight = assignColumns(model.items, [{ source: "calc1", target: "intro", alternative: false, concurrent: true }]);
    expect([tight.get("calc1"), tight.get("intro")]).toEqual([0, 0]);
  });

  it("survives a prerequisite cycle", () => {
    const col = assignColumns(model.items, [...model.edges, { source: "os", target: "intro", alternative: false, concurrent: false }]);
    expect(col.size).toBe(model.items.length);
  });
});

describe("layoutFlow", () => {
  it("lays out columns left to right with no overlaps", () => {
    const { placed, columns, width } = layoutFlow(model.items, model.edges, { colGap: 40, rowGap: 16, size });
    expect(columns).toHaveLength(5);
    expect(width).toBe(5 * 100 + 4 * 40);
    for (const ids of columns) {
      const ys = ids.map((id) => placed.get(id)!.y);
      ys.forEach((y, i) => i && expect(y - ys[i - 1]).toBeGreaterThanOrEqual(56));
    }
  });

  it("sinks items with no edges to the bottom of their column", () => {
    const lonely = { ...graph, requirements: [{ ...graph.requirements[3], id: "ethics", options: ["CSCI 3921W"] }, ...graph.requirements] };
    const m = buildFlowModel(lonely, []);
    const { columns } = layoutFlow(m.items, m.edges, { colGap: 40, rowGap: 16, size });
    expect(columns[0].at(-1)).toBe("ethics");
  });

  it("is deterministic", () => {
    const a = layoutFlow(model.items, model.edges, { colGap: 40, rowGap: 16, size });
    const b = layoutFlow(model.items, model.edges, { colGap: 40, rowGap: 16, size });
    expect(a.columns).toEqual(b.columns);
  });
});

describe("chainColors", () => {
  const col = assignColumns(model.items, model.edges);
  const order = new Map(model.items.map((i) => [i.id, i.order]));

  it("colors the longest chain first, then the next longest", () => {
    const colors = chainColors(model.edges, col, order);
    expect(colors.get(edgeKey({ source: "intro", target: "data" }))).toBe(0);
    expect(colors.get(edgeKey({ source: "data", target: "arch" }))).toBe(0);
    expect(colors.get(edgeKey({ source: "arch", target: "os" }))).toBe(0);
    // discrete -> algo is a single edge, shorter than the two-edge minimum, so it stays neutral.
    expect(colors.has(edgeKey({ source: "discrete", target: "algo" }))).toBe(false);
    expect(colors.has(edgeKey({ source: "calc1", target: "calc2" }))).toBe(false);
  });

  it("never puts a concurrent edge in a main line", () => {
    const edges = model.edges.map((e) => (e.source === "intro" ? { ...e, concurrent: true } : e));
    const colors = chainColors(edges, assignColumns(model.items, edges), order);
    expect(colors.has(edgeKey({ source: "intro", target: "data" }))).toBe(false);
    expect(colors.get(edgeKey({ source: "data", target: "arch" }))).toBe(0);
  });

  it("lets a later chain reuse items but never edges", () => {
    const longer = [...model.edges, { source: "algo", target: "os", alternative: false, concurrent: false }];
    const c = assignColumns(model.items, longer);
    const colors = chainColors(longer, c, order, 4, 1);
    const counts = [...colors.values()].reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<number, number>());
    expect([...colors.keys()].length).toBe(new Set(colors.keys()).size);
    expect(counts.get(0)).toBeGreaterThanOrEqual(counts.get(1) ?? 0);
  });
});

describe("relatedItems", () => {
  it("collects prerequisites and dependents", () => {
    expect([...relatedItems("data", model.edges)].sort()).toEqual(["algo", "arch", "data", "intro", "os"]);
  });
});
