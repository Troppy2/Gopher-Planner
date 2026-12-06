import { forwardRef, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { FlowCardItem, FlowCourseItem, FlowEdge, FlowItem, FlowModel, OptionState } from "../flowchart/model";
import { layoutFlow, assignColumns, type PlacedItem, type Size } from "../flowchart/layout";
import { chainColors, edgeKey, relatedItems } from "../flowchart/chains";
import { optionStatus, othersText, routesText, statusText, wrap } from "../flowchart/text";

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
const PAD = 10;
const CHARS = 20; // about 128px of 12px interface text
const SMALL_CHARS = 22; // 11px text
const CODE_H = 17;
const LINE_H = 15;
const SMALL_H = 14;
const ROW_H = 24;
const MAX_ROWS = 8;
const MARGIN = 16;
const MIN_SCALE = 0.3;
const MAX_SCALE = 2;

interface CourseText { kind: "course"; others: string | null; routes: string[] }
interface CardText { kind: "card"; label: string[]; rules: string[]; summary: string; rows: OptionState[]; hidden: number }
type ItemText = CourseText | CardText;

/** Options picked first (most advanced first), then the rest in catalog order. */
function sortedOptions(card: FlowCardItem) {
  const picked = new Set(card.picked.map((o) => o.code));
  return [...card.picked, ...card.options.filter((o) => !picked.has(o.code))];
}

function textFor(item: FlowItem, open: boolean, all: boolean): ItemText {
  if (item.kind === "course") {
    const routes = routesText(item);
    return {
      kind: "course",
      others: item.otherOptions.length ? othersText(item.otherOptions.length) : null,
      routes: routes ? wrap(routes, SMALL_CHARS, 2) : [],
    };
  }
  const options = sortedOptions(item);
  const shown = !open ? [] : all ? options : options.slice(0, MAX_ROWS);
  return {
    kind: "card",
    label: wrap(item.label, CHARS - 2, 2),
    rules: item.rules.flatMap((r) => wrap(r, SMALL_CHARS, 2)),
    summary: item.picked.length
      ? `${item.picked.length} picked · ${item.options.length} options`
      : `${item.options.length} ${item.options.length === 1 ? "option" : "options"}`,
    rows: shown,
    hidden: open ? options.length - shown.length : 0,
  };
}

function sizeOf(t: ItemText): Size {
  if (t.kind === "course") {
    return { w: W, h: 8 + CODE_H + LINE_H + (t.others ? SMALL_H : 0) + t.routes.length * SMALL_H + 8 };
  }
  const moreRow = t.hidden > 0 || t.rows.length > MAX_ROWS ? ROW_H : 0;
  const body = t.rows.length ? t.rows.length * ROW_H + moreRow + 6 : 0;
  return { w: W, h: headerHeight(t) + body };
}

const headerHeight = (t: CardText) => 8 + t.label.length * LINE_H + t.rules.length * SMALL_H + SMALL_H + 8;

/** A left-to-right bezier, or a vertical one when both ends share a column. */
function edgePath(s: PlacedItem, t: PlacedItem) {
  if (s.col === t.col) {
    const down = s.y < t.y;
    const x = s.x + s.w / 2;
    const y1 = down ? s.y + s.h : s.y;
    const y2 = down ? t.y : t.y + t.h;
    const bend = 24;
    return `M${x},${y1} C${x + bend},${(y1 * 2 + y2) / 3} ${x + bend},${(y1 + y2 * 2) / 3} ${x},${y2}`;
  }
  const x1 = s.x + s.w;
  const y1 = s.y + Math.min(s.h / 2, 24);
  const x2 = t.x;
  const y2 = t.y + Math.min(t.h / 2, 24);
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

/** Prerequisite flowchart of a major: columns are prerequisite depth, arrows point right. */
export const FlowchartView = forwardRef<FlowchartControls, Props>(function FlowchartView({ model, selected, onOpen }, ref) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [all, setAll] = useState<Set<string>>(() => new Set());
  const [active, setActive] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);

  const texts = useMemo(
    () => new Map(model.items.map((i) => [i.id, textFor(i, open.has(i.id), all.has(i.id))])),
    [model, open, all],
  );
  const layout = useMemo(
    () => layoutFlow(model.items, model.edges, { colGap: 56, rowGap: 18, size: (i) => sizeOf(texts.get(i.id)!) }),
    [model, texts],
  );
  const chains = useMemo(() => {
    const order = new Map(model.items.map((i) => [i.id, i.order]));
    return chainColors(model.edges, assignColumns(model.items, model.edges), order);
  }, [model]);
  const related = useMemo(() => (active ? relatedItems(active, model.edges) : null), [active, model.edges]);

  const width = layout.width + MARGIN * 2;
  const height = layout.height + MARGIN * 2;

  useImperativeHandle(ref, () => {
    const zoomTo = (next: number) => {
      const el = scrollRef.current;
      const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
      if (!el) return setScale(s);
      // Keep the point at the center of the view in place.
      const cx = (el.scrollLeft + el.clientWidth / 2) / scale;
      const cy = (el.scrollTop + el.clientHeight / 2) / scale;
      setScale(s);
      requestAnimationFrame(() => el.scrollTo?.({ left: cx * s - el.clientWidth / 2, top: cy * s - el.clientHeight / 2 }));
    };
    return {
      zoomBy: (f) => zoomTo(scale * f),
      fit: () => {
        const el = scrollRef.current;
        if (!el || !el.clientWidth) return;
        setScale(Math.min(1, Math.max(MIN_SCALE, Math.min(el.clientWidth / width, el.clientHeight / height))));
        requestAnimationFrame(() => el.scrollTo?.({ left: 0, top: 0 }));
      },
      reset: () => {
        setScale(1);
        requestAnimationFrame(() => scrollRef.current?.scrollTo?.({ left: 0, top: 0 }));
      },
    };
  }, [scale, width, height]);

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const dim = (id: string) => !!related && !related.has(id);
  const edgeDim = (e: FlowEdge) => !!related && !(related.has(e.source) && related.has(e.target));

  // Neutral edges first so main lines sit on top of them.
  const edges = model.edges
    .filter((e) => layout.placed.has(e.source) && layout.placed.has(e.target))
    .filter((e) => layout.placed.get(e.source)!.col <= layout.placed.get(e.target)!.col)
    .map((e) => ({ e, chain: chains.get(edgeKey(e)) }))
    .sort((a, b) => Number(a.chain != null) - Number(b.chain != null));

  // Column by column, top to bottom, so Tab moves through the chart in reading order.
  const ordered = layout.columns.flat().map((id) => model.items.find((i) => i.id === id)!);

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
            {edges.map(({ e, chain }) => {
              const color = chain != null && !e.concurrent ? CHAIN_COLORS[chain] : null;
              return (
                <path
                  key={edgeKey(e)}
                  data-edge={edgeKey(e)}
                  data-chain={color ? chain : undefined}
                  className={`fc-edge${e.concurrent ? " concurrent" : e.alternative ? " alternative" : ""}${edgeDim(e) ? " dim" : ""}`}
                  d={edgePath(layout.placed.get(e.source)!, layout.placed.get(e.target)!)}
                  stroke={color ?? "var(--border-strong)"}
                  strokeWidth={color ? 2.25 : 1.25}
                  markerEnd={`url(#fc-arrow-${color ? chain : CHAIN_COLORS.length})`}
                />
              );
            })}
          </g>
          {ordered.map((item) => {
            const p = layout.placed.get(item.id)!;
            const t = texts.get(item.id)!;
            const hover = {
              onMouseEnter: () => setActive(item.id),
              onMouseLeave: () => setActive((a) => (a === item.id ? null : a)),
              onFocus: () => setActive(item.id),
              onBlur: () => setActive((a) => (a === item.id ? null : a)),
            };
            return (
              <g key={item.id} transform={`translate(${p.x},${p.y})`} className={`fc-item${dim(item.id) ? " dim" : ""}`} data-item={item.id}>
                {item.kind === "course" ? (
                  <CourseNode item={item} text={t as CourseText} size={p} active={active === item.id} selected={selected === item.code}
                    events={{ ...hover, ...pressable(() => onOpen(item.code)) }} />
                ) : (
                  <CardNode item={item} text={t as CardText} size={p} active={active === item.id} open={open.has(item.id)}
                    selected={selected} onOpen={onOpen}
                    events={{ ...hover, ...pressable(() => setOpen((s) => toggle(s, item.id))) }}
                    onMore={() => setAll((s) => toggle(s, item.id))} />
                )}
              </g>
            );
          })}
        </g>
      </svg>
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

function CourseNode({ item, text, size, active, selected, events }: {
  item: FlowCourseItem; text: CourseText; size: Size; active: boolean; selected: boolean; events: Events;
}) {
  const status = statusText(item.status, item.term);
  const label = [item.code, item.title, status, text.others, routesText(item)].filter(Boolean).join(", ");
  let y = 8 + 13;
  const line = (content: ReactNode, cls: string, h: number) => {
    const el = <text key={cls + y} className={cls} x={PAD} y={y}>{content}</text>;
    y += h;
    return el;
  };
  return (
    <g className={`fc-node ${item.status}`} aria-label={label} {...events}>
      <title>{[item.title, item.label].filter(Boolean).join(" — ")}</title>
      <Ring size={size} show={active} selected={selected} />
      <rect className="fc-box" width={size.w} height={size.h} rx={8} />
      {line(item.code, "fc-code", CODE_H)}
      {line(status, "fc-status", LINE_H)}
      {text.others && line(text.others, "fc-small", SMALL_H)}
      {text.routes.map((r) => line(r, "fc-small", SMALL_H))}
    </g>
  );
}

function CardNode({ item, text, size, active, open, selected, events, onOpen, onMore }: {
  item: FlowCardItem; text: CardText; size: Size; active: boolean; open: boolean; selected: string | null;
  events: Events; onOpen: (code: string) => void; onMore: () => void;
}) {
  let y = 8 + 12;
  const lines: ReactNode[] = [];
  for (const l of text.label) { lines.push(<text key={`l${y}`} className="fc-card-label" x={PAD} y={y}>{l}</text>); y += LINE_H; }
  for (const r of text.rules) { lines.push(<text key={`r${y}`} className="fc-small" x={PAD} y={y}>{r}</text>); y += SMALL_H; }
  lines.push(<text key="sum" className="fc-small strong" x={PAD} y={y}>{text.summary}</text>);
  const headerH = headerHeight(text);
  const rowsTop = headerH;
  const moreLabel = text.hidden > 0 ? `+${text.hidden} more` : text.rows.length > MAX_ROWS ? "Show fewer" : null;
  const label = [item.label, ...item.rules, text.summary].join(", ");
  return (
    <g className={`fc-card${open ? " open" : ""}`}>
      <Ring size={size} show={active} selected={false} />
      <rect className="fc-box" width={size.w} height={size.h} rx={8} />
      <g className="fc-card-head" aria-label={label} aria-expanded={open} {...events}>
        <rect className="fc-hit" width={size.w} height={headerH} rx={8} />
        {lines}
        {open && <line className="fc-divider" x1={PAD} x2={size.w - PAD} y1={headerH - 0.5} y2={headerH - 0.5} />}
        <path className="fc-chevron" d={open ? "M-4,2 L0,-2 L4,2" : "M-4,-2 L0,2 L4,-2"} transform={`translate(${size.w - 14},${16})`} />
      </g>
      {text.rows.map((o, i) => {
        const ry = rowsTop + i * ROW_H;
        const s = optionStatus(o);
        return (
          <g key={o.code} className={`fc-row ${o.status}${selected === o.code ? " selected" : ""}`} transform={`translate(0,${ry})`}
            aria-label={[o.code, s || "Not planned"].join(", ")} {...pressable(() => onOpen(o.code))}>
            <rect className="fc-hit" x={4} width={size.w - 8} height={ROW_H} rx={4} />
            <text className="fc-row-code" x={PAD} y={16}>{o.code}</text>
            {s && <text className="fc-small" x={size.w - PAD} y={16} textAnchor="end">{s}</text>}
          </g>
        );
      })}
      {moreLabel && (
        <g className="fc-row more" transform={`translate(0,${rowsTop + text.rows.length * ROW_H})`} aria-label={moreLabel} {...pressable(onMore)}>
          <rect className="fc-hit" x={4} width={size.w - 8} height={ROW_H} rx={4} />
          <text className="fc-more" x={PAD} y={16}>{moreLabel}</text>
        </g>
      )}
    </g>
  );
}
