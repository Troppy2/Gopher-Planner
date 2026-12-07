import type { FlowCourseItem, FlowStatus, OptionState } from "./model";

/**
 * Greedy word wrap by character count. SVG text does not wrap on its own, and measuring
 * text in the DOM would make the layout depend on fonts loading, so node sizes use a fixed
 * character budget instead. The last allowed line ends in "…" when text is cut.
 */
export function wrap(text: string, maxChars: number, maxLines = Infinity): string[] {
  const lines: string[] = [];
  let line = "";
  // Split on plain spaces only, so a non-breaking space keeps a short name together.
  const words = text.split(/[ \t\n]+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    let word = words[i];
    if (word.length > maxChars) word = `${word.slice(0, maxChars - 1)}…`;
    const next = line ? `${line} ${word}` : word;
    if (next.length <= maxChars) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === maxLines) return clip(lines, maxChars);
  }
  if (line) lines.push(line);
  return lines.length > maxLines ? clip(lines.slice(0, maxLines), maxChars) : lines;
}

function clip(lines: string[], maxChars: number) {
  let last = lines[lines.length - 1];
  // Drop whole words to make room for the ellipsis before cutting inside one.
  while (last.length >= maxChars && last.includes(" ")) last = last.slice(0, last.lastIndexOf(" ")).replace(/[,;:]$/, "");
  lines[lines.length - 1] = `${last.length < maxChars ? last : last.slice(0, maxChars - 1)}…`;
  return lines;
}

/** The status line under a course code. Completed and not planned never show a term. */
export function statusText(status: FlowStatus, term: string | null) {
  if (status === "done") return "✓ Completed";
  if (status === "prog") return "In progress";
  if (status === "plan") return term ?? "Planned";
  return "Not planned";
}

/** Extra line for a course registered for a later term (APAS "FT"). */
export const REGISTERED = "Registered";

/** Short status for an option row inside a card. */
export function optionStatus(o: OptionState) {
  if (o.status === "done") return "✓ Done";
  if (o.status === "prog") return "In progress";
  if (o.status === "plan") return o.term ?? "Planned";
  return "";
}

export const othersText = (n: number) => `or ${n} ${n === 1 ? "other" : "others"}`;

export function routesText(item: Pick<FlowCourseItem, "alternatives">) {
  const others = item.alternatives?.others ?? [];
  // Keep short route names such as "Option 2" on one line.
  const names = others.map((o) => (o.length <= 12 ? o.replace(/ /g, "\u00a0") : o));
  return names.length ? `Other routes: ${names.join(", ")}` : null;
}
