import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildFlowModel } from "../flowchart/model";
import { course, graph, treeGraph } from "../flowchart/fixtures";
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

  it("labels a course registered for a later term as Registered, not In progress", () => {
    const m = buildFlowModel(graph, [course("CSCI 4061", "prog", "Spring 2027")], "Fall 2026");
    render(<FlowchartView model={m} selected={null} onOpen={() => {}} />);
    expect(screen.getByRole("button", { name: /^CSCI 4061, .*Spring 2027, Registered/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^CSCI 4061, .*In progress/ })).not.toBeInTheDocument();
  });

  it("draws a picked elective as its own box and lists the rest on the card", async () => {
    const { onOpen, container } = setup();
    // CSCI 5521 is planned, so it is a course box with the requirement's name.
    expect(screen.getByRole("button", { name: /^CSCI 5521, CSCI 5521 title, Fall 2027/ })).toBeInTheDocument();
    expect(container.querySelector('[data-item="electives/CSCI 5521"]')).not.toBeNull();
    const card = screen.getByRole("button", { name: /^Technical electives, 23 credits, .*1 on the chart · 1 more/ });
    expect(card).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(card);
    expect(card).toHaveAttribute("aria-expanded", "true");
    const rows = [...container.querySelectorAll('[data-item="electives"] [data-row]')].map((r) => r.getAttribute("aria-label"));
    expect(rows).toEqual(["CSCI 5801, Not planned"]);
    await userEvent.click(screen.getByRole("button", { name: "CSCI 5801, Not planned" }));
    expect(onOpen).toHaveBeenCalledWith("CSCI 5801");
  });

  const bigModel = (picked: Parameters<typeof buildFlowModel>[1] = []) => buildFlowModel({
    ...graph,
    requirements: [{ ...graph.requirements[8], options: Array.from({ length: 12 }, (_, i) => `CSCI 5${String(i).padStart(3, "0")}`) }],
  }, picked);
  // Rows drawn on the chart; the modal drawer hides the chart from role queries while it is open.
  const cardRows = (c: HTMLElement) => c.querySelectorAll('[data-item="electives"] [data-row]');

  it("caps an open card at eight rows and lists every option in a side drawer (#49)", async () => {
    const { container } = render(<FlowchartView model={bigModel([course("CSCI 5011", "plan", "Fall 2027")])} selected={null} onOpen={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: /^Technical electives/ }));
    expect(cardRows(container)).toHaveLength(8);
    const height = container.querySelector('[data-item="electives"] .fc-box')!.getAttribute("height");

    // CSCI 5011 is planned and drawn as its own box, so the card lists the other 11.
    await userEvent.click(screen.getByRole("button", { name: "+3 more, show all 12 options" }));
    const drawer = screen.getByRole("dialog", { name: "Technical electives" });
    // The card on the chart keeps its size; the full list is in the drawer, picked option first.
    expect(cardRows(container)).toHaveLength(8);
    expect(container.querySelector('[data-item="electives"] .fc-box')!.getAttribute("height")).toBe(height);
    const rows = within(drawer).getAllByRole("button", { name: /^CSCI 5\d{3}, / });
    expect(rows).toHaveLength(12);
    expect(rows[0]).toHaveAccessibleName("CSCI 5011, Fall 2027");
    expect(within(drawer).getByRole("heading", { name: "Taken or planned" })).toBeInTheDocument();
    expect(within(drawer).getByRole("heading", { name: "Other options" })).toBeInTheDocument();
  });

  it("opens a course from the option drawer and closes the drawer", async () => {
    const onOpen = vi.fn();
    render(<FlowchartView model={bigModel()} selected={null} onOpen={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: /^Technical electives/ }));
    await userEvent.click(screen.getByRole("button", { name: /^\+4 more/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^CSCI 5010, / }));
    expect(onOpen).toHaveBeenCalledWith("CSCI 5010");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("filters the option drawer by code", async () => {
    render(<FlowchartView model={bigModel()} selected={null} onOpen={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: /^Technical electives/ }));
    await userEvent.click(screen.getByRole("button", { name: /^\+4 more/ }));
    const drawer = within(screen.getByRole("dialog"));
    await userEvent.type(drawer.getByRole("searchbox", { name: "Filter options" }), "5011");
    expect(drawer.getAllByRole("button", { name: /^CSCI 5\d{3}, / }).map((b) => b.getAttribute("aria-label"))).toEqual(["CSCI 5011, Not planned"]);
    expect(drawer.getByRole("status")).toHaveTextContent("Showing 1 of 12");
    await userEvent.clear(drawer.getByRole("searchbox", { name: "Filter options" }));
    await userEvent.type(drawer.getByRole("searchbox", { name: "Filter options" }), "MATH");
    expect(drawer.getByRole("status")).toHaveTextContent("No options match");
  });

  it("returns focus to +N more when the option drawer is closed", async () => {
    render(<FlowchartView model={bigModel()} selected={null} onOpen={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: /^Technical electives/ }));
    const more = screen.getByRole("button", { name: /^\+4 more/ });
    await userEvent.click(more);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await vi.waitFor(() => expect(more).toHaveFocus());
  });

  it("on hover, shows what a course unlocks strongly and what it needs faintly", () => {
    const { container } = setup();
    fireEvent.mouseEnter(screen.getByRole("button", { name: /^CSCI 2021,/ }));
    const item = (id: string) => container.querySelector(`[data-item="${id}"]`)!;
    expect(item("arch")).toHaveClass("active");
    expect(item("os")).toHaveClass("next");
    expect(item("data")).toHaveClass("before");
    expect(item("calc2")).toHaveClass("dim");
    expect(container.querySelector('[data-edge="arch->os"]')).toHaveClass("next");
    expect(container.querySelector('[data-edge="data->arch"]')).toHaveClass("before");
    fireEvent.mouseLeave(screen.getByRole("button", { name: /^CSCI 2021,/ }));
    expect(item("calc2")).not.toHaveClass("dim");
  });

  it("keeps other routes out of the box and in the hover text", () => {
    const routed = buildFlowModel({
      ...graph,
      requirements: [{ ...graph.requirements[3], alternatives: { requirement: "Data", shown: "Option 1", others: ["Option 2", "Option 3"] } }],
    }, []);
    render(<FlowchartView model={routed} selected={null} onOpen={() => {}} />);
    const node = screen.getByRole("button", { name: /^CSCI 1933,/ });
    expect(within(node).queryByText(/Other routes/, { selector: "text" })).toBeNull();
    expect(node.querySelector("title")!.textContent).toMatch(/Other routes: Option\u00a0?2, Option\u00a0?3/);
  });

  it("names same-term prerequisites in the hover text instead of a dotted line", () => {
    const m = buildFlowModel(treeGraph, []);
    const { container } = render(<FlowchartView model={m} selected={null} onOpen={() => {}} />);
    expect(container.querySelector(".fc-edge.concurrent")).toBeNull();
    const node = screen.getByRole("button", { name: /^CSCI 1933,/ });
    expect(node.querySelector("title")!.textContent).toContain("Can take in the same term as calc1");
  });

  it("drops a trailing Requirement from a card title but keeps it in the hover text", () => {
    const named = { ...model, items: model.items.map((i) => (i.kind === "card" && i.id === "electives" ? { ...i, label: "Technical Electives Requirement" } : i)) };
    render(<FlowchartView model={named} selected={null} onOpen={() => {}} />);
    const head = screen.getByRole("button", { name: /^Technical Electives Requirement,/ });
    expect(within(head).getByText("Technical Electives", { selector: "text" })).toBeInTheDocument();
    expect(head.querySelector("title")!.textContent).toMatch(/^Technical Electives Requirement/);
  });

  it("shows only the main rule on a closed card", () => {
    render(<FlowchartView model={model} selected={null} onOpen={() => {}} />);
    const head = screen.getByRole("button", { name: /^Technical electives,/ });
    expect(within(head).getByText("23 credits")).toBeInTheDocument();
    expect(within(head).queryByText(/11 of those credits/, { selector: "text" })).toBeNull();
    fireEvent.click(head);
    expect(within(head).getByText(/11 of those credits/, { selector: "text" })).toBeInTheDocument();
  });

  it("spells out text-only prerequisites only for electives still ahead", () => {
    const m = buildFlowModel(treeGraph, [course("CSCI 5801", "done", "Completed")]);
    render(<FlowchartView model={m} selected={null} onOpen={() => {}} />);
    expect(screen.getByRole("button", { name: /^CSCI 5801, CSCI 5801 title, ✓ Completed$/ })).toBeInTheDocument();
  });

  it("gives a picked elective's box its own arrows and notes text-only prerequisites", () => {
    const m = buildFlowModel(treeGraph, [course("CSCI 5521", "plan", "Fall 2027"), course("CSCI 5801", "plan", "Spring 2028")]);
    const { container } = render(<FlowchartView model={m} selected={null} onOpen={() => {}} />);
    expect(container.querySelector('[data-edge="algo->electives/CSCI 5521"]')).not.toBeNull();
    expect(container.querySelector('[data-edge="algo->electives"]')).toBeNull();
    expect(screen.getByRole("button", { name: /^CSCI 5801, CSCI 5801 title, Spring 2028, Needs CSci 3081W or grad student/ })).toBeInTheDocument();
  });

  it("grows to fill a wide screen until the student zooms", async () => {
    const spy = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(5000);
    try {
      const { ref, container } = setup();
      const svg = container.querySelector("svg.fc")!;
      const natural = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
      expect(Number(svg.getAttribute("width"))).toBeCloseTo(natural * 1.3);
      await import("react").then(({ act }) => act(() => ref.current!.zoomBy(1 / 1.3)));
      expect(Number(svg.getAttribute("width"))).toBeCloseTo(natural);
      await import("react").then(({ act }) => act(() => ref.current!.reset()));
      expect(Number(svg.getAttribute("width"))).toBeCloseTo(natural * 1.3);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps its natural size on a narrow screen", () => {
    const spy = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    try {
      const { container } = setup();
      const svg = container.querySelector("svg.fc")!;
      expect(Number(svg.getAttribute("width"))).toBeCloseTo(Number(svg.getAttribute("viewBox")!.split(" ")[2]));
    } finally {
      spy.mockRestore();
    }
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
