import { useState } from "react";
import { CalendarDays, Check, CircleDashed, Clock, Lock, Plus } from "lucide-react";
import type { Course } from "@/api/types";
import { Button, Callout } from "@/ui";
import { credits } from "@/lib/format";
import { courseCode } from "./buildTree";
import type { RequirementTree } from "./buildTree";
/** Evaluator notes, such as grade assumptions: a short muted list that collapses past three. */
export function Notes({ items, prefix = "" }: { items: string[]; prefix?: string }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, 3);
  return (
    <div className="requirements-notes">
      <ul>
        {shown.map((item, i) => (
          <li key={i}>{prefix}{item}</li>
        ))}
      </ul>
      {items.length > 3 && (
        <button type="button" className="requirements-more" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "Show fewer notes" : `Show ${items.length - 3} more notes`}
        </button>
      )}
    </div>
  );
}

interface Props { node: RequirementTree; courses: Course[]; stillNeeded: boolean; satisfied?: boolean; groupLabel: string; root?: boolean; openCourse: (code: string) => void; addCourse: (code: string) => void }
const placed = (course?: Course) => !!course && ['done', 'prog', 'plan'].includes(course.status);
function CourseRow({ code, courses, stillNeeded, satisfied, openCourse, addCourse }: Omit<Props, 'node' | 'groupLabel'> & {code: string}) {
  const course = courses.find(c => c.code === code);
  if (stillNeeded && placed(course)) return null;
  if (!course) return <li className="requirements-course muted">{code}</li>;
  const Icon = { done: Check, prog: Clock, plan: CalendarDays, avail: Plus, block: Lock }[course.status];
  const status = { done: 'Done', prog: 'In progress', plan: `Planned, ${course.term}`, avail: satisfied ? 'Also counts' : 'Needed', block: 'Locked' }[course.status];
  return <li className="requirements-course"><div className="requirements-course-name">
    <span className="requirements-course-line"><a href={`?course=${encodeURIComponent(code)}`} onClick={e => { e.preventDefault(); openCourse(code); }}>{code}</a>
    <span>{course.title}</span></span><span className="muted requirements-course-credits">{credits(course.credits)}</span>
  </div><span className={`badge b-${course.status}`}><Icon className="ic sm" aria-hidden />{status}</span>
    {course.status === 'avail' && !satisfied && <Button variant="ghost" size="sm" aria-label={`Add ${code} to plan`} onClick={() => addCourse(code)}>Add to plan</Button>}
    {course.status === 'block' && <Button variant="ghost" size="sm" aria-label={`Why is ${code} locked?`} onClick={() => openCourse(code)}>Why?</Button>}
  </li>;
}
function Options({ node, ...props }: Props) {
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState('');
  const options = node.options ?? [];
  const priority = (code: string) => node.projectedEvidence.matchedCodes.includes(code) || placed(props.courses.find(c => c.code === code));
  const first = options.filter(priority);
  const rest = options.filter(code => !priority(code));
  const sorted = [...first, ...rest];
  const filtered = sorted.filter(code => {
    const course = props.courses.find(c => c.code === code);
    return (!props.stillNeeded || !placed(course)) && `${code} ${course?.title ?? ''}`.toLowerCase().includes(filter.toLowerCase());
  });
  // A met rule shows the courses that count; alternatives wait behind the button.
  const restLimit = props.satisfied ? 0 : 12;
  const visible = showAll || filter ? filtered : filtered.filter(code => priority(code)).concat(filtered.filter(code => !priority(code)).slice(0, restLimit));
  return <div>{options.length > 30 && <label className="requirements-search">Filter courses<input value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Code or title" /></label>}
    <ul className="requirements-courses">{visible.map(code => <CourseRow key={code} code={code} {...props} />)}</ul>
    {visible.length < filtered.length && <button type="button" className="requirements-more" onClick={()=>setShowAll(true)}>{props.satisfied ? `Show ${filtered.length - visible.length} other courses that count` : `Show all ${options.length} courses`}</button>}
    {!filtered.length && <p className="muted">No courses match this filter.</p>}
  </div>;
}
/** "Complete one option": the option being counted shows; the rest wait behind one button. */
function AnyOptions({ node, next, groupLabel }: { node: RequirementTree; next: Omit<Props, "node">; groupLabel: string }) {
  const counting = node.children.findIndex((child) => child.projectedEvidence.matchedCodes.length > 0);
  const [showOthers, setShowOthers] = useState(counting < 0);
  const hidden = counting < 0 ? 0 : node.children.length - 1;
  return (
    <>
      {node.children.map((child, i) => (showOthers || i === counting) && (
        <section className="requirements-option" key={child.id}>
          {child.type !== "course" && <h5>{child.label !== groupLabel ? child.label : `Option ${i + 1}`}</h5>}
          {i === counting && <span className="badge b-plan"><Check className="ic sm" aria-hidden />Counting toward this</span>}
          <RequirementNode node={child} {...next} />
        </section>
      ))}
      {hidden > 0 && (
        <button type="button" className="requirements-more" aria-expanded={showOthers} onClick={() => setShowOthers(!showOthers)}>
          {showOthers ? "Hide other options" : hidden === 1 ? "Show the other option" : `Show ${hidden} other options`}
        </button>
      )}
    </>
  );
}

export function RequirementNode({ node, root, ...props }: Props) {
  const satisfied = props.satisfied || node.projectedStatus === 'satisfied';
  const next = { ...props, satisfied };
  const e = node.projectedEvidence;
  let heading = '';
  // A group's top-level "all" is implied by the group itself.
  if (node.type === 'all' && !root) heading = 'Complete all of these';
  if (node.type === 'any') heading = 'Complete one option';
  if (node.type === 'count') heading = e.minCourses !== undefined ? `Choose ${e.minCourses} of these ${node.options?.length ?? 0}` : `Up to ${e.maxCourses} of these count`;
  if (node.type === 'credits') heading = `Earn ${e.requiredCredits} credits from these courses`;
  // "Met" only from completed courses; a rule covered by in-progress or planned courses is "On track".
  // An "up to N" cap is a limit, not a goal, so it never shows a status.
  const cap = node.type === 'count' && e.minCourses === undefined;
  const badge = cap ? null
    : node.completedStatus === 'satisfied' ? <span className="badge b-done"><Check className="ic sm" aria-hidden />Met</span>
    : node.projectedStatus === 'satisfied' ? <span className="badge b-plan"><CircleDashed className="ic sm" aria-hidden />On track</span>
    : null;
  return <div className="requirements-rule">
    {heading && <h4>{heading}{badge}</h4>}
    {node.label !== props.groupLabel && node.type !== 'course' && node.type !== 'review' && <p className="muted">{node.label}</p>}
    {node.type === 'count' && e.minCourses !== undefined && <p>{e.matchedCourses} of {e.minCourses} chosen</p>}
    {node.type === 'credits' && <p>{e.matchedCredits} of {e.requiredCredits} credits</p>}
    {node.type === 'review' ? <Callout tone="warn" title="Check this one with your advisor">{node.details.map((d,i)=><p key={i}>{d}</p>)}</Callout> : <Notes items={node.details} prefix={e.appliedAdjustments.length > 0 ? "Adjusted: " : ""} />}
    {node.type === 'course' && <ul className="requirements-courses"><CourseRow code={courseCode(node)} {...next} /></ul>}
    {(node.type === 'count' || node.type === 'credits') && <Options node={node} {...next} />}
    {node.type === 'any'
      ? <AnyOptions node={node} next={next} groupLabel={props.groupLabel} />
      : node.children.map(child => <RequirementNode key={child.id} node={child} {...next} />)}
  </div>;
}
