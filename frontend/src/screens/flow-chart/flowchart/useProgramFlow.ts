import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/api/client";
import { getProgramGraph, getPrograms } from "@/api/endpoints";
import { queryKeys } from "@/api/queryKeys";
import type { Course, ProgramGraph } from "@/api/types";
import { buildFlowModel, type FlowModel } from "./model";

export type ProgramFlowState =
  | { kind: "loading" }
  | { kind: "no-major" }
  | { kind: "unknown-major"; major: string }
  | { kind: "needs-term" }
  | { kind: "error"; retry: () => void }
  | { kind: "ready"; graph: ProgramGraph; model: FlowModel };

/**
 * Loads the graph for the student's major and catalog term, and combines it with
 * the plan's courses. `enabled` is false while the Graph tab is hidden, so the
 * Semesters tab never pays for these requests.
 */
export function useProgramFlow({ major, catalogTerm, currentTerm, courses, enabled }: {
  major: string | null | undefined;
  catalogTerm: string | null;
  /** Courses registered for later terms are drawn as planned, not in progress. */
  currentTerm: string | null;
  courses: Course[];
  enabled: boolean;
}): ProgramFlowState {
  const programsQ = useQuery({ queryKey: queryKeys.programs, queryFn: getPrograms, enabled: enabled && !!major, staleTime: Infinity });
  const programId = programsQ.data?.programs.find(p => p.name === major)?.id ?? null;
  const graphQ = useQuery({
    queryKey: queryKeys.programGraph(programId ?? "", catalogTerm),
    queryFn: () => getProgramGraph(programId!, catalogTerm),
    enabled: enabled && !!programId && !!catalogTerm,
    staleTime: Infinity,
  });
  const model = useMemo(() => graphQ.data ? buildFlowModel(graphQ.data, courses, currentTerm) : null, [graphQ.data, courses, currentTerm]);

  if (!major) return { kind: "no-major" };
  if (programsQ.error) return { kind: "error", retry: () => void programsQ.refetch() };
  if (!programsQ.data) return { kind: "loading" };
  if (!programId) return { kind: "unknown-major", major };
  if (!catalogTerm) return { kind: "needs-term" };
  if (graphQ.error) {
    if (graphQ.error instanceof ApiError && graphQ.error.serverCode === "catalog_term_required") return { kind: "needs-term" };
    return { kind: "error", retry: () => void graphQ.refetch() };
  }
  if (!graphQ.data || !model) return { kind: "loading" };
  return { kind: "ready", graph: graphQ.data, model };
}
