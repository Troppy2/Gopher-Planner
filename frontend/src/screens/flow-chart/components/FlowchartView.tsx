import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { FlowCardItem, FlowCourseItem, FlowEdge, FlowItem, FlowModel, OptionState } from "../flowchart/model";
import { layoutFlow, assignColumns, type PlacedItem, type Size } from "../flowchart/layout";
import { chainColors, downstreamItems, edgeKey, upstreamItems } from "../flowchart/chains";
import { REGISTERED, optionStatus, othersText, routesText, statusText, wrap } from "../flowchart/text";
import { OptionsDrawer } from "./OptionsDrawer";

/** Zoom controls the screen's toolbar drives. */
export interface FlowchartControls {
  zoomBy: (factor: number) => void;
  fit: () => void;
  reset: () => void;
}

interface Props {
  model: FlowModel;
  /** Course code open in the course drawer, outlined on the chart. */
  selected: string | null;
  onOpen: (code: string) => void;
}

/** Main-line colors from docs/design-rules.md. Gold is kept for the hover and focus highlight. */
export const CHAIN_COLORS = ["#7A0019", "#1E6B4A", "#8A5000", "#201A1B"];

const W = 148;
/** Elective cards sit alone in the last column, so they can be wider without crowding courses. */
const WIDE = 190;
const WIDE_EXTRA = 6; // characters gained per line at WIDE
const PAD = 10;
const CHARS = 20; // about 128px of 12px interface text
const SMALL_CHARS = 22; // 11px text
const CODE_H = 17;
const LINE_H = 15;
const SMALL_H = 14;
const ROW_H = 24;
const MAX_ROWS = 8;
const NOTE_LINES = 4;
const MARGIN = 32; // room for same-column arrows that bend out left of the first column
const SIDE = 26; // how far a same-column arrow bends out into the gap beside its column
const MIN_SCALE = 0.3;
const MAX_SCALE = 2;
/** Automatic fit only enlarges a chart that is narrower than the screen, up to this much. */
const MAX_AUTO = 1.3;

interface CourseText { kind: "course"; others: string | null; registered: boolean }
interface Row { o: OptionState; note: string[]; full: string | null }
interface CardText { kind: "card"; w: number; label: string[]; rules: string[]; summary: string; rows: Row[]; hidden: number }
type ItemText = CourseText | CardText;

/**
 * Options the card itself lists: picked ones first (most advanced first), then the rest in
 * catalog order, leaving out picked options that are drawn as course boxes of their own.
 */
function sortedOptions(card: FlowCardItem) {
  const picked = new Set(card.picked.map((o) => o.code));
  const onChart = new Set(card.onChart);
  return [...card.picked, ...card.options.filter((o) => !picked.has(o.code))].filter((o) => !onChart.has(o.code));
}

function textFor(item: FlowItem, open: boolean): ItemText {
  if (item.kind === "course") {
    return { kind: "course", others: item.otherOptions.length ? othersText(item.otherOptions.length) : null, registered: !!item.registered };
  }
  const options = sortedOptions(item);
  // The rest of a long list opens in a side drawer, so the card never grows past MAX_ROWS.
  const shown = open ? options.slice(0, MAX_ROWS) : [];
  const extra = item.singlePick ? 0 : WIDE_EXTRA;
  return {
    kind: "card",
    w: item.singlePick ? W : WIDE,
    // A trailing "Requirement" adds nothing on a requirement card; the hover text keeps the full name.
    // Leave room for the chevron on the first line.
    label: wrap(item.label.replace(/\s+requirements?$/i, ""), CHARS - 4 + extra, 3),
    // Closed cards show only the main rule; the rest appear when the card is open.
    rules: (open ? item.rules : item.rules.slice(0, 1)).flatMap((r) => wrap(r, SMALL_CHARS + extra, 2)),
    summary: item.onChart.length
      ? `${item.onChart.length} on the chart · ${item.options.length - item.onChart.length} more`
      : item.picked.length
        ? `${item.picked.length} picked · ${item.options.length} options`
        : `${item.options.length} ${item.options.length === 1 ? "option" : "options"}`,
    rows: shown.map((o) => {
      // Only courses still ahead need their prerequisites spelled out.
      const full = o.status === "plan" ? item.notes[o.code] ?? null : null;
      return { o, full, note: full ? wrap(`Needs ${full}`, SMALL_CHARS + extra, NOTE_LINES) : [] };
    }),
    hidden: open ? options.length - shown.length : 0,
  };
}

const rowHeight = (r: Row) => ROW_H + (r.note.length ? r.note.length * SMALL_H + 4 : 0);
const headerHeight = (t: CardText) => 8 + t.label.length * LINE_H + t.rules.length * SMALL_H + SMALL_H + 8;

/** Top of each option row inside a card, measured from the card's top. */
function rowTops(t: CardText) {
  const tops: number[] = [];
  let y = headerHeight(t);
  for (const r of t.rows) {
    tops.push(y);
    y += rowHeight(r);
  }
  return { tops, end: y };
}

function sizeOf(t: ItemText): Size {
  if (t.kind === "course") return { w: W, h: 8 + CODE_H + LINE_H + (t.registered ? SMALL_H : 0) + (t.others ? SMALL_H : 0) + 8 };
  const { end } = rowTops(t);
  const more = t.hidden > 0 ? ROW_H : 0;
  return { w: t.w, h: t.rows.length ? end + more + 6 : headerHeight(t) };
}

/**
 * A left-to-right bezier between columns. Within one column the arrow leaves from the left
 * side, bends out into the gap and comes back in, so it never runs behind the boxes between.
 * `ty` overrides the target's anchor height (an option row inside an open card).
 */
function edgePath(s: PlacedItem, t: PlacedItem, ty?: number) {
  const anchor = (p: PlacedItem) => p.y + Math.min(p.h / 2, 24);
  const y2 = ty ?? anchor(t);
  if (s.col === t.col) {
    const y1 = anchor(s);
    return `M${s.x},${y1} C${s.x - SIDE},${y1} ${t.x - SIDE},${y2} ${t.x},${y2}`;
  }
  const x1 = s.x + s.w;
  const y1 = anchor(s);
  const x2 = t.x;
  const dx = Math.max(24, (x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

const pressable = (action: () => void) => ({
  tabIndex: 0,
  role: "button" as const,
  onClick: action,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      action();
    }
  },
});

type Focus = "active" | "next" | "before" | "dim" | null;

/** Prerequisite flowchart of a major: columns are prerequisite depth, arrows point right. */
export const FlowchartView = forwardRef<FlowchartControls, Props>(function FlowchartView({ model, selected, onOpen }, ref) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  /** Card whose full option list is open in the side drawer. */
  const [listed, setListed] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  // Until the student zooms, the chart grows to fill wide screens; "Reset view" turns this back on.
  const [auto, setAuto] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  const byId = useMemo(() => new Map(model.items.map((i) => [i.id, i])), [model]);
  const texts = useMemo(
    () => new Map(model.items.map((i) => [i.id, textFor(i, open.has(i.id))])),
    [model, open],
  );
  const layout = useMemo(
    () => layoutFlow(model.items, model.edges, { colGap: 56, rowGap: 18, size: (i) => sizeOf(texts.get(i.id)!) }),
    [model, texts],
  );
  const chains = useMemo(() => {
    const order = new Map(model.items.map((i) => [i.id, i.order]));
    // Arrows into elective rows are context, not main lines.
    return chainColors(model.edges.filter((e) => !e.targetOption), assignColumns(model.items, model.edges), order);
  }, [model]);

  // Hover is about the future: what this course unlocks is drawn strongly, what it needs faintly.
  const next = useMemo(() => (active ? downstreamItems(active, model.edges) : null), [active, model.edges]);
  const before = useMemo(() => (active ? upstreamItems(active, model.edges) : null), [active, model.edges]);
  const focusOf = (id: string): Focus =>
    !active ? null : id === active ? "active" : next!.has(id) ? "next" : before!.has(id) ? "before" : "dim";
  const edgeFocus = (e: FlowEdge): Focus => {
    if (!active) return null;
    const s = focusOf(e.source);
    const t = focusOf(e.target);
    if ((s === "active" || s === "next") && t === "next") return "next";
    if ((t === "active" || t === "before") && s === "before") return "before";
    return "dim";
  };
  // Option rows that the hovered course leads to.
  const unlockedRows = new Set(
    model.edges.filter((e) => e.targetOption && edgeFocus(e) === "next").map((e) => `${e.target}|${e.targetOption}`),
  );

  const width = layout.width + MARGIN * 2;
  const height = layout.height + MARGIN * 2;

  /** Scale that fills the available width, never below 1 (narrow screens scroll instead). */
  const autoScale = () => {
    const w = scrollRef.current?.clientWidth ?? 0;
    return w ? Math.max(1, Math.min(MAX_AUTO, w / width)) : 1;
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!auto || !el) return;
    setScale(autoScale());
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setScale(autoScale()));
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, width]);

  useImperativeHandle(ref, () => {
    const zoomTo = (nextScale: number) => {
      const el = scrollRef.current;
      const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScale));
      if (!el) return setScale(s);
      // Keep the point at the center of the view in place.
      const cx = (el.scrollLeft + el.clientWidth / 2) / scale;
      const cy = (el.scrollTop + el.clientHeight / 2) / scale;
      setScale(s);
      requestAnimationFrame(() => el.scrollTo?.({ left: cx * s - el.clientWidth / 2, top: cy * s - el.clientHeight / 2 }));
    };
    return {
      zoomBy: (f) => {
        setAuto(false);
        zoomTo(scale * f);
      },
      fit: () => {
        const el = scrollRef.current;
        if (!el || !el.clientWidth) return;
        setAuto(false);
        setScale(Math.min(1, Math.max(MIN_SCALE, Math.min(el.clientWidth / width, el.clientHeight / height))));
        requestAnimationFrame(() => el.scrollTo?.({ left: 0, top: 0 }));
      },
      reset: () => {
        setAuto(true);
        setScale(autoScale());
        requestAnimationFrame(() => scrollRef.current?.scrollTo?.({ left: 0, top: 0 }));
      },
    };
  }, [scale, width, height]);

  const toggle = (set: Set<string>, id: string) => {
    const n = new Set(set);
    if (!n.delete(id)) n.add(id);
    return n;
  };

  /** Where an arrow into an elective row lands: the row when the card is open and shows it. */
  const rowAnchor = (e: FlowEdge) => {
    if (!e.targetOption || !open.has(e.target)) return undefined;
    const t = texts.get(e.target) as CardText;
    const i = t.rows.findIndex((r) => r.o.code === e.targetOption);
    if (i < 0) return undefined;
    return layout.placed.get(e.target)!.y + rowTops(t).tops[i] + ROW_H / 2;
  };

  const nameOf = (id: string) => {
    const i = byId.get(id);
    return !i ? id : i.kind === "course" ? i.code : i.label;
  };

  // Neutral edges first so main lines sit on top of them, and hovered lines on top of all.
  const edges = model.edges
    .filter((e) => layout.placed.has(e.source) && layout.placed.has(e.target))
    // Arrows point right; only "may take together" shares a column. An unused option of a
    // "one of these" group that sits level with or right of the course is not drawn.
    .filter((e) => {
      const s = layout.placed.get(e.source)!.col;
      const t = layout.placed.get(e.target)!.col;
      return s < t || (s === t && e.concurrent);
    })
    .map((e) => ({ e, chain: chains.get(edgeKey(e)), focus: edgeFocus(e) }))
    .sort((a, b) => Number(a.chain != null) - Number(b.chain != null) || Number(a.focus === "next") - Number(b.focus === "next"));

  const listedCard = listed ? byId.get(listed) : undefined;
  // Closing the list returns focus to its "+N more" button; picking a course leaves focus to the course drawer.
  const picking = useRef(false);
  const restoreFocus = (event: Event, id: string) => {
    event.preventDefault();
    if (picking.current) {
      picking.current = false;
      return;
    }
    const item = [...(scrollRef.current?.querySelectorAll<SVGGElement>("[data-item]") ?? [])].find((g) => g.dataset.item === id);
    item?.querySelector<SVGGElement>(".fc-row.more")?.focus();
  };

  // Column by column, top to bottom, so Tab moves through the chart in reading order.
  const ordered = layout.columns.flat().map((id) => byId.get(id)!);

  return (
    <div className="fc-scroll surf" ref={scrollRef}>
      <svg
        className="fc"
        width={width * scale}
        height={height * scale}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label="Prerequisite flowchart"
      >
        <defs>
          {[...CHAIN_COLORS, "neutral"].map((c, i) => (
            <marker key={c} id={`fc-arrow-${i}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L8,4 L0,8 z" fill={c === "neutral" ? "var(--border-strong)" : c} />
            </marker>
          ))}
        </defs>
        <g transform={`translate(${MARGIN},${MARGIN})`}>
          <g className="fc-edges" aria-hidden>
            {edges.map(({ e, chain, focus }) => {
              const color = chain != null ? CHAIN_COLORS[chain] : null;
              return (
                <path
                  key={`${edgeKey(e)}#${e.targetOption ?? ""}`}
                  data-edge={edgeKey(e)}
                  data-chain={color ? chain : undefined}
                  // Main lines are always solid; a dashed gray line means "one of several options".
                  className={`fc-edge${!color && e.alternative ? " alternative" : ""}${focus ? ` ${focus}` : ""}`}
                  d={edgePath(layout.placed.get(e.source)!, layout.placed.get(e.target)!, rowAnchor(e))}
                  stroke={color ?? "var(--border-strong)"}
                  strokeWidth={(color ? 2.25 : 1.25) + (focus === "next" ? 1.25 : 0)}
                  markerEnd={`url(#fc-arrow-${color ? chain : CHAIN_COLORS.length})`}
                />
              );
            })}
          </g>
          {ordered.map((item) => {
            const p = layout.placed.get(item.id)!;
            const t = texts.get(item.id)!;
            const focus = focusOf(item.id);
            const hover = {
              onMouseEnter: () => setActive(item.id),
              onMouseLeave: () => setActive((a) => (a === item.id ? null : a)),
              onFocus: () => setActive(item.id),
              onBlur: () => setActive((a) => (a === item.id ? null : a)),
            };
            const sameTerm = model.edges.filter((e) => e.target === item.id && e.concurrent).map((e) => nameOf(e.source));
            return (
              <g key={item.id} transform={`translate(${p.x},${p.y})`} className={`fc-item${focus ? ` ${focus}` : ""}`} data-item={item.id}>
                {item.kind === "course" ? (
                  <CourseNode item={item} text={t as CourseText} size={p} active={focus === "active"} selected={selected === item.code}
                    sameTerm={sameTerm} events={{ ...hover, ...pressable(() => onOpen(item.code)) }} />
                ) : (
                  <CardNode item={item} text={t as CardText} size={p} active={focus === "active"} open={open.has(item.id)}
                    selected={selected} onOpen={onOpen} unlocked={unlockedRows}
                    events={{ ...hover, ...pressable(() => setOpen((s) => toggle(s, item.id))) }}
                    onMore={() => setListed(item.id)} />
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {listedCard?.kind === "card" && (
        <OptionsDrawer
          key={listedCard.id}
          card={listedCard}
          selected={selected}
          onClose={() => setListed(null)}
          onPick={(code) => {
            picking.current = true;
            setListed(null);
            onOpen(code);
          }}
          onCloseAutoFocus={(event) => restoreFocus(event, listedCard.id)}
        />
      )}
    </div>
  );
});

type Events = ReturnType<typeof pressable> & Record<string, unknown>;

function Ring({ size, show, selected }: { size: Size; show: boolean; selected: boolean }) {
  if (!show && !selected) return null;
  return (
    <rect className={show ? "fc-ring" : "fc-ring selected"} x={-4} y={-4} width={size.w + 8} height={size.h + 8} rx={11} />
  );
}

/** Hover text: details that would crowd the box. */
export function courseTooltip(item: FlowCourseItem, sameTerm: string[]) {
  return [
    item.title,
    item.label && item.label !== item.title ? `Requirement: ${item.label}` : null,
    sameTerm.length ? `Can take in the same term as ${sameTerm.join(", ")}` : null,
    item.needs ? `Needs ${item.needs} (catalog text)` : null,
    routesText(item),
  ].filter(Boolean).join("\n");
}

function CourseNode({ item, text, size, active, selected, sameTerm, events }: {
  item: FlowCourseItem; text: CourseText; size: Size; active: boolean; selected: boolean; sameTerm: string[]; events: Events;
}) {
  const status = statusText(item.status, item.term);
  const tip = courseTooltip(item, sameTerm);
  const label = [item.code, item.title, status, text.registered ? REGISTERED : null, text.others,
    item.needs ? `Needs ${item.needs}` : null, routesText(item)].filter(Boolean).join(", ");
  let y = 8 + 13;
  const line = (content: ReactNode, cls: string, h: number) => {
    const el = <text key={cls + y} className={cls} x={PAD} y={y}>{content}</text>;
    y += h;
    return el;
  };
  return (
    <g className={`fc-node ${item.status}`} aria-label={label} {...events}>
      <title>{tip}</title>
      <Ring size={size} show={active} selected={selected} />
      <rect className="fc-box" width={size.w} height={size.h} rx={8} />
      {line(item.code, "fc-code", CODE_H)}
      {line(status, "fc-status", LINE_H)}
      {text.registered && line(REGISTERED, "fc-small", SMALL_H)}
      {text.others && line(text.others, "fc-small", SMALL_H)}
    </g>
  );
}

function CardNode({ item, text, size, active, open, selected, unlocked, events, onOpen, onMore }: {
  item: FlowCardItem; text: CardText; size: Size; active: boolean; open: boolean; selected: string | null;
  unlocked: Set<string>; events: Events; onOpen: (code: string) => void; onMore: () => void;
}) {
  let y = 8 + 12;
  const lines: ReactNode[] = [];
  for (const l of text.label) { lines.push(<text key={`l${y}`} className="fc-card-label" x={PAD} y={y}>{l}</text>); y += LINE_H; }
  for (const r of text.rules) { lines.push(<text key={`r${y}`} className="fc-small" x={PAD} y={y}>{r}</text>); y += SMALL_H; }
  lines.push(<text key="sum" className="fc-small strong" x={PAD} y={y}>{text.summary}</text>);
  const headerH = headerHeight(text);
  const { tops, end } = rowTops(text);
  const moreLabel = text.hidden > 0 ? `+${text.hidden} more` : null;
  // The drawer lists every option, including the ones drawn as boxes.
  const label = [item.label, ...item.rules, text.summary].join(", ");
  return (
    <g className={`fc-card${open ? " open" : ""}`}>
      <Ring size={size} show={active} selected={false} />
      <rect className="fc-box" width={size.w} height={size.h} rx={8} />
      <g className="fc-card-head" aria-label={label} aria-expanded={open} {...events}>
        <title>{[item.label, ...item.details].join("\n")}</title>
        <rect className="fc-hit" width={size.w} height={headerH} rx={8} />
        {lines}
        {open && <line className="fc-divider" x1={PAD} x2={size.w - PAD} y1={headerH - 0.5} y2={headerH - 0.5} />}
        <path className="fc-chevron" d={open ? "M-4,2 L0,-2 L4,2" : "M-4,-2 L0,2 L4,-2"} transform={`translate(${size.w - 14},${16})`} />
      </g>
      {text.rows.map((r, i) => {
        const s = optionStatus(r.o);
        const h = rowHeight(r);
        const lit = unlocked.has(`${item.id}|${r.o.code}`);
        return (
          <g key={r.o.code} className={`fc-row ${r.o.status}${selected === r.o.code ? " selected" : ""}${lit ? " unlocked" : ""}`}
            transform={`translate(0,${tops[i]})`} data-row={r.o.code}
            aria-label={[r.o.code, s || "Not planned", r.o.registered ? REGISTERED : null, r.full ? `Needs ${r.full}` : null].filter(Boolean).join(", ")} {...pressable(() => onOpen(r.o.code))}>
            {r.full && <title>{`Needs ${r.full} (catalog text)`}</title>}
            <rect className="fc-hit" x={4} width={size.w - 8} height={h} rx={4} />
            <text className="fc-row-code" x={PAD} y={16}>{r.o.code}</text>
            {s && <text className="fc-small" x={size.w - PAD} y={16} textAnchor="end">{s}</text>}
            {r.note.map((n, j) => <text key={j} className="fc-small" x={PAD} y={16 + SMALL_H * (j + 1)}>{n}</text>)}
          </g>
        );
      })}
      {moreLabel && (
        <g className="fc-row more" transform={`translate(0,${end})`} aria-label={`${moreLabel}, show all ${item.options.length} options`}
          aria-haspopup="dialog" {...pressable(onMore)}>
          <rect className="fc-hit" x={4} width={size.w - 8} height={ROW_H} rx={4} />
          <text className="fc-more" x={PAD} y={16}>{moreLabel}</text>
        </g>
      )}
    </g>
  );
}
