import { useState } from "react";
import { Drawer } from "@/ui";
import type { FlowCardItem, OptionState } from "../flowchart/model";
import { REGISTERED, optionStatus } from "../flowchart/text";

/** Above this many options the list gets a filter box. */
const FILTER_AT = 10;

interface Props {
  card: FlowCardItem;
  /** Course code open in the course drawer, marked in the list. */
  selected: string | null;
  onClose: () => void;
  /** A course was chosen from the list. */
  onPick: (code: string) => void;
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * Every option of a requirement card, in a side drawer. The card on the chart shows only the
 * first few options, so a long list (technical electives) does not stretch the chart.
 */
export function OptionsDrawer({ card, selected, onClose, onPick, onCloseAutoFocus }: Props) {
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLowerCase();
  const matches = (o: OptionState) => !query || `${o.code} ${card.titles[o.code] ?? ""}`.toLowerCase().includes(query);
  const picked = new Set(card.picked.map((o) => o.code));
  const pickedRows = card.picked.filter(matches);
  const otherRows = card.options.filter((o) => !picked.has(o.code) && matches(o));
  const shown = pickedRows.length + otherRows.length;

  const row = (o: OptionState) => {
    const status = [optionStatus(o), o.registered ? REGISTERED : ""].filter(Boolean).join(" · ");
    // Only courses still ahead need their prerequisites spelled out.
    const note = o.status === "plan" ? card.notes[o.code] : undefined;
    const title = card.titles[o.code];
    return (
      <li key={o.code}>
        <button
          type="button"
          className={`fc-opt ${o.status}${selected === o.code ? " selected" : ""}`}
          aria-label={[o.code, title, status || "Not planned", note ? `Needs ${note}` : null].filter(Boolean).join(", ")}
          aria-current={selected === o.code ? "true" : undefined}
          onClick={() => onPick(o.code)}
        >
          <span className="fc-opt-main">
            <span className="fc-opt-code">{o.code}</span>
            {title && <span className="fc-opt-title">{title}</span>}
            {note && <span className="fc-opt-note">Needs {note}</span>}
          </span>
          <span className="fc-opt-status">{status || "Not planned"}</span>
        </button>
      </li>
    );
  };

  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={card.label}
      subtitle={card.rules.join(" · ")}
      closeLabel="Close option list"
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <p className="fc-opt-summary">
        {card.picked.length ? `${card.picked.length} picked · ` : ""}
        {card.options.length} {card.options.length === 1 ? "option" : "options"}. Select a course for details.
      </p>
      {card.options.length > FILTER_AT && (
        <label className="fc-opt-filter">
          Filter options
          <input
            type="search"
            className="input"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Course code or title"
          />
        </label>
      )}
      {query && (
        <p className="muted" role="status">
          {shown ? `Showing ${shown} of ${card.options.length}` : `No options match “${filter.trim()}”.`}
        </p>
      )}
      {pickedRows.length > 0 && (
        <section className="fc-opt-group" aria-labelledby="fc-opt-picked">
          <h3 id="fc-opt-picked">Taken or planned</h3>
          <ul className="fc-opt-list">{pickedRows.map(row)}</ul>
        </section>
      )}
      {otherRows.length > 0 && (
        <section className="fc-opt-group" aria-labelledby="fc-opt-other">
          <h3 id="fc-opt-other">{pickedRows.length || card.picked.length ? "Other options" : "Options"}</h3>
          <ul className="fc-opt-list">{otherRows.map(row)}</ul>
        </section>
      )}
    </Drawer>
  );
}
