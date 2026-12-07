/**
 * Coach-mark tips. Each tip points at one element. A tip with a `path` shows the first time the
 * student opens that screen; a tip without one shows the first time its element appears (a drawer,
 * a section). Seen tips are remembered in this browser only.
 */
export interface Tip {
  id: string;
  path?: string;
  selector: string;
  title: string;
  body: string;
}

export const TIPS: Tip[] = [
  {
    id: "search", path: "/dashboard", selector: ".hdr .btn-search",
    title: "Search anything",
    body: "Find any UMN course, professor, or course code from any screen. On a computer, press Ctrl K.",
  },
  {
    id: "dash-current", path: "/dashboard", selector: "[aria-labelledby='cur-h']",
    title: "This semester",
    body: "Your current classes. Edit semester opens this term in your plan.",
  },
  {
    id: "dash-requirements", path: "/dashboard", selector: "[aria-labelledby='req-h']",
    title: "Your degree requirements",
    body: "Met means your completed courses cover it. On track means your plan covers it. Select a row to see what's still needed.",
  },
  {
    id: "nav", path: "/dashboard", selector: ".pill-nav",
    title: "Getting around",
    body: "Switch between your dashboard, your four-year plan, the course catalog, and settings.",
  },
  {
    id: "plan-view", path: "/flow-chart", selector: ".flow-view",
    title: "Two ways to see your plan",
    body: "Semesters lays out your courses term by term. Graph shows which courses unlock which.",
  },
  {
    id: "plan-build", path: "/flow-chart", selector: "[data-tip='build']",
    title: "Build plan",
    body: "Fills your remaining semesters from your major's requirements and your credit load. You can move, swap, or remove any course after.",
  },
  {
    id: "plan-requirements", path: "/flow-chart", selector: "[data-tip='requirements']",
    title: "Check your requirements",
    body: "See which degree requirements are met, on track, or still needed, and add missing courses from there.",
  },
  {
    id: "catalog-search", path: "/catalog", selector: ".searchbar",
    title: "Search the catalog",
    body: "Type a course code, title, or topic. Select a result for its prerequisites and description, then add it to your plan.",
  },
  {
    id: "catalog-filters", path: "/catalog", selector: ".filters",
    title: "Narrow it down",
    body: "Filter by subject, level, credits, term offered, and availability.",
  },
  {
    id: "settings-goals", path: "/settings", selector: "[aria-labelledby='s-goals']",
    title: "Change your goals",
    body: "Update your major here, and your credit load and graduation term just below. Changes save on their own. Rebuild your plan after a big change.",
  },
  {
    id: "course-prereqs", selector: ".prerequisite-section",
    title: "Reading prerequisites",
    body: "Each course shows Completed, In progress, Planned, or Not taken. Select a course code to open that course.",
  },
];

const KEY = "gp.tips.seen";
const OFF = "gp.tips.off";

function read(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export const seenTips = () => new Set(read(KEY));
export const tipsOff = () => localStorage.getItem(OFF) === "1";

export function markSeen(id: string) {
  const seen = seenTips();
  seen.add(id);
  localStorage.setItem(KEY, JSON.stringify([...seen]));
}

export function turnTipsOff() {
  localStorage.setItem(OFF, "1");
}

/** Show every tip again, from the start. */
export function resetTips() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(OFF);
  dispatchEvent(new Event("gp-tips-reset"));
}
