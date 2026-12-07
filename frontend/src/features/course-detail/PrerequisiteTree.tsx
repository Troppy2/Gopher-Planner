import { AlertCircle, CalendarDays, Check, CheckCircle2, CircleDashed, Clock, HelpCircle, Minus } from "lucide-react";
import type { Course, PrerequisiteExpression } from "@/api/types";

/** done: met by completed courses. covered: met once in-progress or planned courses finish. check: has a condition we can't verify. */
export type PrereqState = "done" | "covered" | "check" | "missing";

type Group = { type: "any_of" | "all_of"; requirements: PrerequisiteExpression[] };

const isGroup = (node: PrerequisiteExpression): node is Group =>
  (node.type === "any_of" || node.type === "all_of") && Array.isArray((node as Group).requirements);

function courseCode(node: PrerequisiteExpression) {
  const code = (node as { course_code?: unknown }).course_code;
  return typeof code === "string" && code.trim() ? code.toUpperCase() : null;
}

function conditionText(node: PrerequisiteExpression) {
  const text = (node as { text?: unknown }).text;
  return typeof text === "string" && text.trim() ? text : null;
}

/** Drop wrapper groups: a one-item group becomes its item, and a group inside a group of the same kind merges up. */
export function simplify(node: PrerequisiteExpression): PrerequisiteExpression {
  if (!isGroup(node)) return node;
  const kids = node.requirements.map(simplify).flatMap((kid) => (isGroup(kid) && kid.type === node.type ? kid.requirements : [kid]));
  return kids.length === 1 ? kids[0] : { type: node.type, requirements: kids };
}

export function prereqState(node: PrerequisiteExpression, courses: Course[]): PrereqState {
  if (node.type === "course") {
    const course = courses.find((c) => c.code === courseCode(node));
    if (course?.status === "done") return "done";
    if (course?.status === "prog" || course?.status === "plan") return "covered";
    return "missing";
  }
  if (!isGroup(node)) return "check";
  const states = node.requirements.map((kid) => prereqState(kid, courses));
  if (!states.length) return "check";
  const order: PrereqState[] = node.type === "all_of" ? ["missing", "check", "covered", "done"] : ["done", "covered", "check", "missing"];
  return order.find((state) => states.includes(state))!;
}

const SUMMARY: Record<PrereqState, { cls: string; text: string; Icon: typeof Check }> = {
  done: { cls: "done", text: "You've completed the prerequisites.", Icon: CheckCircle2 },
  covered: { cls: "covered", text: "Covered by courses you're taking or have planned.", Icon: CircleDashed },
  check: { cls: "check", text: "Includes a condition we can't check. Confirm it with your advisor.", Icon: HelpCircle },
  missing: { cls: "missing", text: "You haven't met these yet.", Icon: AlertCircle },
};

const GROUP_BADGE: Partial<Record<PrereqState, { cls: string; text: string; Icon: typeof Check }>> = {
  done: { cls: "b-done", text: "Met", Icon: Check },
  covered: { cls: "b-plan", text: "Covered by plan", Icon: CircleDashed },
};

interface Props {
  expression: PrerequisiteExpression;
  courses: Course[];
  onOpenCourse: (code: string) => void;
}

/** A course's prerequisites in plain language, each course marked with where the student stands. */
export function PrerequisiteTree({ expression, courses, onOpenCourse }: Props) {
  const root = simplify(expression);
  const summary = SUMMARY[prereqState(root, courses)];
  return (
    <div className="prq">
      <p className={`prq-summary ${summary.cls}`}>
        <summary.Icon className="ic sm" aria-hidden />
        {summary.text}
      </p>
      <Node node={root} courses={courses} onOpenCourse={onOpenCourse} />
    </div>
  );
}

function Node({ node, courses, onOpenCourse, settled = false }: Omit<Props, "expression"> & { node: PrerequisiteExpression; settled?: boolean }) {
  if (isGroup(node)) {
    const state = prereqState(node, courses);
    const badge = GROUP_BADGE[state];
    // Once one option of "any one of these" is met, the other options aren't needed.
    const optionsSettled = settled || (node.type === "any_of" && (state === "done" || state === "covered"));
    return (
      <section className="prq-group">
        <p className="prq-heading">
          {node.type === "any_of" ? "Take any one of these" : "Take all of these"}
          {badge && (
            <span className={`badge ${badge.cls}`}>
              <badge.Icon className="ic sm" aria-hidden />
              {badge.text}
            </span>
          )}
        </p>
        <ul className="prq-list">
          {node.requirements.map((kid, i) => (
            <li key={i} className={isGroup(kid) ? "prq-nested" : undefined}>
              {i > 0 && node.type === "any_of" && <span className="prq-or" aria-hidden>or</span>}
              <Node node={kid} courses={courses} onOpenCourse={onOpenCourse} settled={optionsSettled} />
            </li>
          ))}
        </ul>
      </section>
    );
  }

  const code = node.type === "course" ? courseCode(node) : null;
  if (!code) {
    return (
      <div className="prq-row prq-condition">
        <HelpCircle className="ic sm" aria-hidden />
        <span>{conditionText(node) ?? "Additional requirement"}</span>
      </div>
    );
  }

  const course = courses.find((c) => c.code === code);
  const status =
    course?.status === "done" ? { cls: "b-done", text: "Completed", Icon: Check }
    : course?.status === "prog" ? { cls: "b-prog", text: "In progress", Icon: Clock }
    : course?.status === "plan" ? { cls: "b-plan", text: course.term ? `Planned, ${course.term}` : "Planned", Icon: CalendarDays }
    : settled ? { cls: "b-avail", text: "Not needed", Icon: Minus }
    : { cls: "b-short", text: "Not taken", Icon: AlertCircle };
  return (
    <div className="prq-row">
      <span className="prq-course">
        <a href={`?course=${encodeURIComponent(code)}`} onClick={(e) => { e.preventDefault(); onOpenCourse(code); }}>{code}</a>
        {course?.title && <span className="muted">{course.title}</span>}
        {(node as { concurrent?: unknown }).concurrent === true && <span className="muted prq-note">Can be taken the same term</span>}
      </span>
      <span className={`badge ${status.cls}`}>
        <status.Icon className="ic sm" aria-hidden />
        {status.text}
      </span>
    </div>
  );
}
