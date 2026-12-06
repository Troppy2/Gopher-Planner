import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import { api, server } from "@/test/server";
import { renderWithProviders } from "@/test/render";
import { actionPlan, actionProfile } from "@/test/planning";
import { usePlanDraft } from "@/features/plan/plan.store";
import FlowChartScreen from "./FlowChartScreen";
import { graph } from "./flowchart/fixtures";

it("keeps the user's scroll position when generation finishes", async () => {
  usePlanDraft.getState().clear();
  const scroll = vi.fn();
  const previous = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
  let finish!: () => void, calls = 0;
  const ready = new Promise<void>(resolve => { finish = resolve; });
  const plan = { ...actionPlan, catalogTerm: "Fall 2026" };
  server.use(http.get(api("/plan"), () => HttpResponse.json(plan)),
    http.get(api("/profile"), () => HttpResponse.json(actionProfile)),
    http.get(api("/summary"), () => HttpResponse.json({ creditsCompleted: 0, creditsTotal: 24 })),
    http.post(api("/plans/generate"), async () => { calls++; await ready; return HttpResponse.json({ jobId: "synthetic", status: "succeeded", warnings: [], plan }); }));
  try {
    renderWithProviders(<FlowChartScreen />, { route: "/?build=1" });
    await screen.findByText("Building your plan…");
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.queryByText("Building your plan…")).not.toBeInTheDocument());
    expect(calls).toBe(1);
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    HTMLElement.prototype.scrollIntoView = previous;
    vi.unstubAllGlobals();
    usePlanDraft.getState().clear();
  }
});

describe("Graph tab", () => {
  const programs = { programs: [{ id: "cs", name: "CS", officialName: "CS", catalogTerms: ["Fall 2026"], reviewed: true }] };
  const serve = (profile: Partial<typeof actionProfile>, plan: Partial<typeof actionPlan>, graphResponse: () => Response) => {
    let graphCalls = 0;
    server.use(
      http.get(api("/plan"), () => HttpResponse.json({ ...actionPlan, ...plan })),
      http.get(api("/profile"), () => HttpResponse.json({ ...actionProfile, ...profile })),
      http.get(api("/summary"), () => HttpResponse.json({ creditsCompleted: 0, creditsTotal: 24 })),
      http.get(api("/programs"), () => HttpResponse.json(programs)),
      http.get(api("/programs/cs/graph"), () => { graphCalls++; return graphResponse(); }),
    );
    return () => graphCalls;
  };
  beforeEach(() => usePlanDraft.getState().clear());

  it("asks for a major when the profile has none", async () => {
    serve({ major: "" }, {}, () => HttpResponse.json(graph));
    renderWithProviders(<FlowChartScreen />, { route: "/?view=graph" });
    expect(await screen.findByText("Pick your major to see its flowchart")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open settings" })).toHaveAttribute("href", "/settings");
  });

  it("asks for a catalog year before loading the graph", async () => {
    const calls = serve({ major: "CS" }, { catalogTerm: null, availableCatalogTerms: ["Fall 2026"] }, () => HttpResponse.json(graph));
    renderWithProviders(<FlowChartScreen />, { route: "/?view=graph" });
    expect(await screen.findByText("Pick your catalog year to see the flowchart")).toBeInTheDocument();
    expect(calls()).toBe(0);
  });

  it("treats catalog_term_required like a missing catalog year", async () => {
    serve({ major: "CS" }, { catalogTerm: "Fall 2026" },
      () => HttpResponse.json({ error: "Select a catalog term for this program", code: "catalog_term_required" }, { status: 400 }));
    renderWithProviders(<FlowChartScreen />, { route: "/?view=graph" });
    expect(await screen.findByText("Pick your catalog year to see the flowchart")).toBeInTheDocument();
  });

  it("warns when the program's requirements aren't reviewed", async () => {
    serve({ major: "CS" }, { catalogTerm: "Fall 2026" },
      () => HttpResponse.json({ ...graph, program: { ...graph.program, reviewed: false } }));
    renderWithProviders(<FlowChartScreen />, { route: "/?view=graph" });
    expect(await screen.findByText("These requirements aren't reviewed yet")).toBeInTheDocument();
  });

  it("draws the major's flowchart with the plan's statuses", async () => {
    serve({ major: "CS" }, { catalogTerm: "Fall 2026", courses: [{ ...actionPlan.courses[0], code: "CSCI 1933", status: "prog", term: "Fall 2026" }] },
      () => HttpResponse.json(graph));
    renderWithProviders(<FlowChartScreen />, { route: "/?view=graph" });
    expect(await screen.findByRole("group", { name: "Prerequisite flowchart" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^CSCI 1933, .*In progress/ })).toBeInTheDocument();
    expect(screen.queryByText("These requirements aren't reviewed yet")).not.toBeInTheDocument();
  });

  it("shows a fixed sentence, not the server's message, when the graph fails", async () => {
    serve({ major: "CS" }, { catalogTerm: "Fall 2026" },
      () => HttpResponse.json({ error: "Internal detail", code: "boom" }, { status: 500 }));
    renderWithProviders(<FlowChartScreen />, { route: "/?view=graph" });
    expect(await screen.findByText("We couldn't load the flowchart")).toBeInTheDocument();
    expect(screen.getByText("The flowchart didn't load. Check your connection and try again.")).toBeInTheDocument();
    expect(screen.queryByText(/Internal detail/)).not.toBeInTheDocument();
  });

  it("doesn't request programs on the Semesters tab", async () => {
    let programCalls = 0;
    serve({ major: "CS" }, { catalogTerm: "Fall 2026", availableCatalogTerms: ["Fall 2026"] }, () => HttpResponse.json(graph));
    server.use(http.get(api("/programs"), () => { programCalls++; return HttpResponse.json(programs); }));
    renderWithProviders(<FlowChartScreen />, { route: "/" });
    await screen.findByRole("radio", { name: /Semesters/ });
    await screen.findByLabelText("Catalog year");
    expect(programCalls).toBe(0);
  });
});
