import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildFlowModel } from "../flowchart/model";
import { course, graph } from "../flowchart/fixtures";
import { CHAIN_COLORS, FlowchartView, type FlowchartControls } from "./FlowchartView";

const model = buildFlowModel(graph, [
  course("CSCI 1133", "done", "Fall 2025"),
  course("MATH 1271", "done", "Fall 2025"),
  course("CSCI 1933", "prog", "Fall 2026"),
  course("CSCI 2021", "plan", "Spring 2027"),
  course("CSCI 5521", "plan", "Fall 2027"),
]);

const setup = (selected: string | null = null) => {
  const onOpen = vi.fn();
  const ref = createRef<FlowchartControls>();
  const view = render(<FlowchartView ref={ref} model={model} selected={selected} onOpen={onOpen} />);
  return { onOpen, ref, ...view };
};

describe("FlowchartView", () => {
  it("labels each course with its code and status", () => {
    setup();
    expect(screen.getByRole("button", { name: /^CSCI 1133, .*✓ Completed/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^CSCI 1933, .*In progress/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^CSCI 2021, .*Spring 2027/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^CSCI 4061, .*Not planned/ })).toBeInTheDocument();
  });

  it("notes other options for a choice the student already made", () => {
    setup();
    expect(screen.getByRole("button", { name: /^MATH 1271, .*or 1 other/ })).toBeInTheDocument();
  });

  it("puts prerequisites left of the courses that need them", () => {
    const { container } = setup();
    const x = (id: string) => Number(container.querySelector(`[data-item="${id}"]`)!.getAttribute("transform")!.match(/translate\(([\d.]+)/)![1]);
    expect(x("intro")).toBeLessThan(x("data"));
    expect(x("data")).toBeLessThan(x("arch"));
    expect(x("arch")).toBeLessThan(x("os"));
  });

  it("colors the longest prerequisite chain maroon and draws alternative edges dashed", () => {
    const { container } = setup();
    const chain0 = [...container.querySelectorAll('path[data-chain="0"]')];
    expect(chain0.length).toBeGreaterThanOrEqual(2);
    expect(chain0[0]).toHaveAttribute("stroke", CHAIN_COLORS[0]);
    expect(container.querySelector('[data-edge="calc1->calc2"]')).toHaveClass("alternative");
  });

  it("opens the course drawer from a course, by click or keyboard", async () => {
    const { onOpen } = setup();
    await userEvent.click(screen.getByRole("button", { name: /^CSCI 2021,/ }));
    expect(onOpen).toHaveBeenCalledWith("CSCI 2021");
    screen.getByRole("button", { name: /^CSCI 4061,/ }).focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpen).toHaveBeenLastCalledWith("CSCI 4061");
  });

  it("opens an elective card to list its options with the picked one first", async () => {
    const { onOpen } = setup();
    const card = screen.getByRole("button", { name: /^Technical electives, 23 credits/ });
    expect(card).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^CSCI 5521, Fall 2027/ })).not.toBeInTheDocument();
    await userEvent.click(card);
    expect(card).toHaveAttribute("aria-expanded", "true");
    const rows = screen.getAllByRole("button", { name: /^CSCI 5(521|801), / });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["CSCI 5521, Fall 2027", "CSCI 5801, Not planned"]);
    await userEvent.click(rows[1]);
    expect(onOpen).toHaveBeenCalledWith("CSCI 5801");
  });

  it("caps an open card at eight rows with a +N more button", async () => {
    const big = buildFlowModel({
      ...graph,
      requirements: [{ ...graph.requirements[8], options: Array.from({ length: 12 }, (_, i) => `CSCI 5${String(i).padStart(3, "0")}`) }],
    }, []);
    render(<FlowchartView model={big} selected={null} onOpen={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: /^Technical electives/ }));
    expect(screen.getAllByRole("button", { name: /^CSCI 5\d{3}, / })).toHaveLength(8);
    await userEvent.click(screen.getByRole("button", { name: "+4 more" }));
    expect(screen.getAllByRole("button", { name: /^CSCI 5\d{3}, / })).toHaveLength(12);
    expect(screen.getByRole("button", { name: "Show fewer" })).toBeInTheDocument();
  });

  it("dims items outside the hovered course's prerequisite lines", () => {
    const { container } = setup();
    fireEvent.mouseEnter(screen.getByRole("button", { name: /^CSCI 2021,/ }));
    const item = (id: string) => container.querySelector(`[data-item="${id}"]`)!;
    expect(item("data")).not.toHaveClass("dim");
    expect(item("os")).not.toHaveClass("dim");
    expect(item("calc2")).toHaveClass("dim");
    fireEvent.mouseLeave(screen.getByRole("button", { name: /^CSCI 2021,/ }));
    expect(item("calc2")).not.toHaveClass("dim");
  });

  it("shows other routes on an item that has them", () => {
    const routed = buildFlowModel({
      ...graph,
      requirements: [{ ...graph.requirements[3], alternatives: { requirement: "Data", shown: "Option 1", others: ["Option 2", "Option 3"] } }],
    }, []);
    render(<FlowchartView model={routed} selected={null} onOpen={() => {}} />);
    expect(within(screen.getByRole("button", { name: /^CSCI 1933,/ })).getByText("Option 2, Option 3")).toBeInTheDocument();
  });

  it("zooms the SVG and resets it", async () => {
    const { ref, container } = setup();
    const svg = container.querySelector("svg.fc")!;
    const w = Number(svg.getAttribute("width"));
    await import("react").then(({ act }) => act(() => ref.current!.zoomBy(1.5)));
    expect(Number(svg.getAttribute("width"))).toBeCloseTo(w * 1.5);
    await import("react").then(({ act }) => act(() => ref.current!.reset()));
    expect(Number(svg.getAttribute("width"))).toBeCloseTo(w);
  });
});
