import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CalendarDays, Maximize, Minus, Network, Plus, RefreshCw } from "lucide-react";
import { Button, Callout, EmptyState, IconButton, SegmentedControl, Select } from "@/ui";
import { usePlan } from "@/features/plan/usePlan";
import { useCourseParam } from "@/features/course-detail/useCourseParam";
import { useRequirementsParam } from "@/features/requirements/useRequirementsParam";
import { lastPlanIndex } from "@/features/plan/planRules";
import { useMediaQuery, useReducedMotion } from "@/hooks/useMediaQuery";
import { ElectiveNote } from "@/features/plan/PlanLabels";
import { SemesterView } from "./components/SemesterView";
import { CHAIN_COLORS, FlowchartView, type FlowchartControls } from "./components/FlowchartView";
import { PlannerSkeleton } from "@/features/loading/ScreenSkeletons";
import { useProgramFlow, type ProgramFlowState } from "./flowchart/useProgramFlow";
import "./flow-chart.css";


type ViewMode = "sem" | "graph";

export default function FlowChartScreen() {
  const [params, setParams] = useSearchParams();
  const view: ViewMode = params.get("view") === "graph" ? "graph" : "sem";
  const course = useCourseParam();
  const requirements = useRequirementsParam();
  const { plan, profile, courses, goal, isLoading, error, refetch, add, addCourse, editCredits, remove, build, buildState, catalogTerm, selectCatalogTerm, announcement, announce: setLive, pendingCount } = usePlan();
  const [confirmBuild, setConfirmBuild] = useState(false);
  const reduced = useReducedMotion();
  // Phones can't hover, so the graph hint talks about tapping and swiping instead.
  const canHover = useMediaQuery("(hover: hover)");
  const graph = useRef<FlowchartControls>(null);
  const buildRequested = useRef(false);
  const flow = useProgramFlow({ major: profile?.major, catalogTerm, currentTerm: plan?.currentTerm ?? null, courses, enabled: view === "graph" && !!plan && !!profile });

  const setParam = (key: string, value: string | null) => {
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (value === null) p.delete(key);
        else p.set(key, value);
        return p;
      },
      { replace: true },
    );
  };

  const focusHeading = (id: string) => {
    requestAnimationFrame(() => {
      const h = document.getElementById(id);
      h?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
      h?.focus({ preventScroll: true });
    });
  };

  // ?term=Spring 2027 scrolls to that semester card.
  const termParam = params.get("term");
  useEffect(() => {
    if (!plan || !termParam) return;
    const i = plan.terms.indexOf(termParam);
    if (i >= 0) focusHeading(termParam === plan.currentTerm ? "semh-current" : `semh-${i}`);
    setParam("term", null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, termParam]);

  // ?build=1 asks the server for a dry-run plan and shows it as an unsaved draft.
  const wantsBuild = params.get("build") === "1";
  const needsYear = !!plan && !catalogTerm && plan.availableCatalogTerms.length > 0;
  const runBuild = async () => {
    if (!plan || !profile) return;
    if (needsYear) {
      setLive("Choose your catalog year before building a plan.");
      return;
    }
    try {
      await build();
      setLive(`Planner built through ${plan.terms[lastPlanIndex(plan, profile)]}. Review it, then keep it or discard it.`);
    } catch {
      setLive("The planner could not build a draft. Try again.");
    }
  };
  useEffect(() => {
    if (!wantsBuild) { buildRequested.current = false; return; }
    if (buildRequested.current || !plan || !profile) return;
    buildRequested.current = true;
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.delete("build");
        p.delete("view");
        return p;
      },
      { replace: true },
    );
    void runBuild();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsBuild, plan, profile]);

  if (error) {
    return (
      <div className="page">
        <EmptyState
          title="We couldn't load your plan"
          action={
            <Button onClick={() => refetch()}>
              <RefreshCw className="ic sm" aria-hidden />
              Try again
            </Button>
          }
        >
          Your plan didn't come back. Check your connection and try again.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className={view === "sem" ? "page flow-sem" : "page"}>
      <div className="pg-head flow-head">
        <h1 className="title">My plan</h1>
        <div className="flow-actions">
          <Button variant="ghost" size="sm" data-tip="requirements" onClick={() => requirements.open()}>Requirements</Button>
          {confirmBuild ? <>
            <span className="muted">Replace {pendingCount} unsaved {pendingCount === 1 ? "edit" : "edits"}?</span>
            <Button variant="ghost" size="sm" onClick={() => setConfirmBuild(false)}>Cancel</Button>
            <Button size="sm" onClick={() => { setConfirmBuild(false); void runBuild(); }}>Rebuild</Button>
          </> : <Button size="sm" data-tip="build" disabled={!plan || !profile || needsYear || buildState.isPending}
            title={needsYear ? "Pick your catalog year first" : undefined}
            onClick={() => pendingCount > 0 ? setConfirmBuild(true) : void runBuild()}>
            <CalendarDays className="ic sm" aria-hidden />Build plan
          </Button>}
          <SegmentedControl<ViewMode>
          label="View"
          className="flow-view"
          value={view}
          onChange={(v) => setParam("view", v === "graph" ? "graph" : null)}
          options={[
            { value: "sem", label: "Semesters", icon: <CalendarDays className="ic sm" aria-hidden /> },
            { value: "graph", label: "Graph", icon: <Network className="ic sm" aria-hidden /> },
          ]}
          />
        </div>
      </div>

      <p className="vh" role="status" aria-live="polite">
        {announcement}
      </p>
      <ElectiveNote credits={plan?.electiveCredits} />

      {buildState.isPending && (
        <section className="buildcard surf" role="status" aria-labelledby="build-h">
          <h2 className="h2" id="build-h">
            Building your plan…
          </h2>
          <div className="indeterminate" aria-hidden><span /></div>
        </section>
      )}
      {buildState.isError && (
        <Callout tone="error" title="Couldn't build a plan">
          {buildState.error.message}{" "}
          <Button size="sm" variant="ghost" onClick={() => void runBuild()}>Try again</Button>
        </Callout>
      )}
      {needsYear && (
        <Callout tone="info" title="Pick your catalog year to build a plan">
          Use the year on your APAS report.
        </Callout>
      )}
      {plan && view === "sem" && plan.availableCatalogTerms.length > 0 && <div className="semester-catalog-year">
        <Select label="Catalog year" value={catalogTerm ?? ""} onChange={selectCatalogTerm} options={plan.availableCatalogTerms} />
      </div>}

      {isLoading || !plan || !profile ? (
        <PlannerSkeleton view={view} />
      ) : view === "sem" ? (
        <SemesterView
          plan={plan}
          profile={profile}
          courses={courses}
          goal={goal}
          onOpen={course.open}
          onCredits={editCredits}
          onAddCourse={(course, term) => { addCourse(course, term); setLive(`${course.code} added to ${term}.`); }}
          onAdd={(code, i) => {
            add(code, plan.terms[i]);
            setLive(`${code} assigned to ${plan.terms[i]}.`);
          }}
          onRemove={(code, i) => {
            remove(code);
            setLive(`${code} removed from ${plan.terms[i]}.`);
          }}
        />
      ) : (
        <>
          <div className="tb surf">
            {plan.availableCatalogTerms.length > 0 ? (
              <Select
                ariaLabel="Catalog year"
                className="tb-sel"
                value={catalogTerm ?? ""}
                onChange={(term) => selectCatalogTerm(term)}
                options={plan.availableCatalogTerms}
              />
            ) : (
              <span className="muted">{profile.major || "No major selected"}</span>
            )}
            <span className="sp" />
            <div className="zoom">
              <IconButton label="Zoom out" onClick={() => graph.current?.zoomBy(1 / 1.2)}>
                <Minus className="ic" aria-hidden />
              </IconButton>
              <IconButton label="Zoom in" onClick={() => graph.current?.zoomBy(1.2)}>
                <Plus className="ic" aria-hidden />
              </IconButton>
              <IconButton label="Fit plan to screen" onClick={() => graph.current?.fit()}>
                <Maximize className="ic" aria-hidden />
              </IconButton>
              <Button variant="ghost" size="sm" onClick={() => graph.current?.reset()}>
                Reset view
              </Button>
            </div>
          </div>
          {flow.kind === "ready" ? <>
            {!flow.graph.program.reviewed && (
              <Callout tone="warn" title="These requirements aren't reviewed yet">
                {flow.graph.program.name} was mapped from the catalog automatically. Check it against your APAS report.
              </Callout>
            )}
            <FlowLegend />
            <FlowchartView ref={graph} model={flow.model} selected={course.code} onOpen={course.open} />
            <p className="hint graph-hint">{canHover ? "Hover a course to see what it unlocks. " : ""}{canHover ? "Select" : "Tap"} a course for details, or a requirement card to see its options. {canHover ? "" : "Swipe to scroll the chart."}</p>
          </> : <FlowStateMessage state={flow} hasTerms={plan.availableCatalogTerms.length > 0} />}
        </>
      )}
    </div>
  );
}


/** Everything the Graph tab shows before the program graph is ready. */
function FlowStateMessage({ state, hasTerms }: { state: Exclude<ProgramFlowState, { kind: "ready" }>; hasTerms: boolean }) {
  switch (state.kind) {
    case "loading":
      return <PlannerSkeleton view="graph" />;
    case "no-major":
      return (
        <EmptyState title="Pick your major to see its flowchart" action={<Link className="btn" to="/settings">Open settings</Link>}>
          The flowchart shows every course in your major and the prerequisites that connect them.
        </EmptyState>
      );
    case "unknown-major":
      return (
        <EmptyState title="No flowchart for this major yet" action={<Link className="btn" to="/settings">Open settings</Link>}>
          We don't have requirements for {state.major}. Check the major in your settings.
        </EmptyState>
      );
    case "needs-term":
      return (
        <EmptyState title="Pick your catalog year to see the flowchart">
          {hasTerms ? "Choose it above. Use the year on your APAS report." : "Your major has no catalog year we support yet."}
        </EmptyState>
      );
    case "error":
      return (
        <EmptyState
          title="We couldn't load the flowchart"
          action={<Button onClick={state.retry}><RefreshCw className="ic sm" aria-hidden />Try again</Button>}
        >
          The flowchart didn't load. Check your connection and try again.
        </EmptyState>
      );
  }
}

/** Status is shown by border and text, so the legend draws the borders, not colors. */
function FlowLegend() {
  const box = (props: { fill?: string; stroke?: string; strokeWidth?: number; strokeDasharray?: string }) => (
    <svg viewBox="0 0 16 16" aria-hidden>
      <rect x="1.5" y="3" width="13" height="10" rx="2.5" fill={props.fill ?? "var(--surface-card)"} stroke={props.stroke ?? "var(--muted)"}
        strokeWidth={props.strokeWidth ?? 1} strokeDasharray={props.strokeDasharray} />
    </svg>
  );
  const line = (stroke: string, width: number, dash?: string) => (
    <svg className="wide" viewBox="0 0 28 16" aria-hidden>
      <path d="M2 8H26" stroke={stroke} strokeWidth={width} strokeDasharray={dash} />
    </svg>
  );
  return (
    <ul className="legend" aria-label="Legend">
      <li>{box({ fill: "var(--surface-pressed)", stroke: "var(--border-strong)" })}Completed</li>
      <li>{box({ stroke: "var(--ink)", strokeWidth: 2.5 })}In progress</li>
      <li>{box({})}Planned</li>
      <li>{box({ strokeDasharray: "3 2" })}Not planned</li>
      <li>{line(CHAIN_COLORS[0], 2.25)}Main prerequisite line</li>
      <li>{line("var(--border-strong)", 1.5)}Required prerequisite</li>
      <li>{line("var(--border-strong)", 1.5, "6 4")}One of several options</li>
    </ul>
  );
}
