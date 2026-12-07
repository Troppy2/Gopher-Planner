import { useCallback, useEffect, useId, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowLeft } from "lucide-react";
import { StepHeader } from "./components/StepHeader";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { generatePlan, getPlan, updateProfile } from "@/api/endpoints";
import { queryKeys } from "@/api/queryKeys";
import type { GenerateResult, TermId } from "@/api/types";
import { translateWarning } from "@/lib/warnings";
import { Button, Callout, ProgressBar, StepList } from "@/ui";
import { useOnboarding } from "./onboarding.store";
import "./onboarding.css";

const STEPS = ["Reading your coursework", "Confirming your catalog year", "Placing courses by term", "Saving your plan"];
const VERSION_WARNINGS = ["program_version_unconfirmed", "program_version_unavailable"];

export default function BuildingPlanScreen() {
  const qc = useQueryClient();
  const reset = useOnboarding((s) => s.reset);
  const name = useId();
  const plan = useQuery({ queryKey: queryKeys.plan, queryFn: getPlan });
  const [selected, setSelected] = useState<TermId | null>(null);
  const [confirmed, setConfirmed] = useState<TermId | null | undefined>(undefined);
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [finished, setFinished] = useState(false);
  const [running, setRunning] = useState(false);

  // A known program needs an explicit catalog year; unknown majors continue without one.
  // With only one year on offer there is nothing to choose, so it is used without asking.
  const onlyTerm = plan.data?.availableCatalogTerms.length === 1 ? plan.data.availableCatalogTerms[0] : null;
  const needsChoice = !!plan.data && !plan.data.catalogTerm && plan.data.availableCatalogTerms.length > 1;
  useEffect(() => {
    if (plan.data && confirmed === undefined && !needsChoice) setConfirmed(plan.data.catalogTerm ?? onlyTerm);
  }, [plan.data, confirmed, needsChoice, onlyTerm]);

  const run = useCallback(async (term: TermId | null) => {
    setRunning(true);
    setFailed(false);
    setResult(null);
    try {
      const generated = await generatePlan({ catalogTerm: term });
      setResult(generated);
      qc.setQueryData(queryKeys.plan, generated.plan);
      if (!generated.warnings.some((code) => VERSION_WARNINGS.includes(code))) {
        // Only a confirmed (or unknown) program completes onboarding.
        const profile = await updateProfile({ onboarded: true });
        qc.setQueryData(queryKeys.profile, profile);
        reset();
        setFinished(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setRunning(false);
    }
  }, [qc, reset]);

  useEffect(() => {
    if (confirmed !== undefined && !result && !failed && !running && !finished) void run(confirmed);
  }, [confirmed, result, failed, running, finished, run]);

  const versionProblem = result?.warnings.some((code) => VERSION_WARNINGS.includes(code));
  const choosing = !!plan.data && ((needsChoice && confirmed === undefined) || !!versionProblem);
  const done = finished ? 4 : result ? 3 : confirmed !== undefined ? 2 : plan.data ? 1 : 0;
  // Nothing is running while the student picks a catalog year or after a failure.
  const paused = (choosing && !running) || failed || !!plan.error;
  const subtitle = finished
    ? "Review it on your dashboard."
    : choosing && !running
      ? "Paused until you pick your catalog year below."
      : failed
        ? "Something went wrong."
        : "This takes a few seconds.";
  const warnings = (result?.warnings ?? []).filter((code) => !VERSION_WARNINGS.includes(code));
  const navigate = useNavigate();
  // Nothing to read on this screen once the plan is ready, so go straight to the dashboard.
  useEffect(() => {
    if (finished && warnings.length === 0) navigate("/dashboard", { replace: true });
  }, [finished, warnings.length, navigate]);

  return (
    <>
      <StepHeader step={3} total={3} />
      <h1 className="title">
        {finished ? "Your plan is ready" : "Building your plan"}
      </h1>
      <p className="sub" role="status">
        {subtitle}
      </p>
      <div className="gen surf">
        <ProgressBar label="Plan progress" value={done} max={STEPS.length} />
        <StepList steps={STEPS} done={done} paused={paused} />
      </div>

      {plan.error && (
        <Callout tone="error" title="We couldn't load your plan.">{plan.error.message}</Callout>
      )}

      {choosing && (
        <Callout tone="warn" title="Your plan is waiting on you">
          Pick your catalog year below, then press <b>Build my plan</b> to finish.
        </Callout>
      )}

      {choosing && (
        <fieldset className="panel surf">
          <legend className="h2">Choose the catalog year you follow</legend>
          <p className="muted">
            Requirements change between catalog years. Pick the year on your APAS report, usually the term you started your major.
          </p>
          {plan.data.availableCatalogTerms.map((term) => (
            <label key={term} className="radio-card">
              <input type="radio" name={name} value={term} checked={selected === term} onChange={() => setSelected(term)} />
              <span>{term}</span>
            </label>
          ))}
          <div>
            <Button
              disabled={!selected || running}
              onClick={() => {
                // Clearing the result lets the effect generate with the newly confirmed year exactly once.
                setResult(null);
                setConfirmed(selected);
              }}
            >
              Build my plan
            </Button>
          </div>
        </fieldset>
      )}

      {warnings.length > 0 && (
        <div className="stack" style={{ marginBottom: 16 }}>
          {warnings.map((code) => (
            <Callout key={code} tone="info" title={translateWarning(code)} />
          ))}
        </div>
      )}

      {failed && (
        <div style={{ marginBottom: 16 }}>
          <Callout tone="error" title="We couldn't build your plan.">
            Your profile and coursework are saved. Try again.
          </Callout>
        </div>
      )}
      <div className="actions">
        {/* Back stays available until the plan is saved, so a wrong major or target can be fixed. */}
        {!finished && !running ? (
          <Button variant="ghost" onClick={() => navigate("/onboarding/profile")}>
            <ArrowLeft className="ic sm" aria-hidden />
            Back
          </Button>
        ) : (
          <span />
        )}
        {failed ? (
          <Button onClick={() => void run(confirmed ?? null)}>Try again</Button>
        ) : finished ? (
          <Link className="btn" to="/dashboard">
            Go to dashboard
          </Link>
        ) : null}
      </div>
    </>
  );
}
