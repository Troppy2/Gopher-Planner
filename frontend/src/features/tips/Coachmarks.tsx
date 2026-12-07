import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useLocation } from "react-router";
import { Lightbulb, X } from "lucide-react";
import { Button, IconButton } from "@/ui";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { TIPS, markSeen, seenTips, tipsOff, turnTipsOff } from "./tips";
import type { Tip } from "./tips";
import "./tips.css";

const CARD_WIDTH = 320;
const GAP = 12;
const visible = (el: Element) => el.getClientRects().length > 0;

/** The first unseen tip for this screen whose element is on the page. A blocking dialog pauses tips outside it. */
function nextTip(pathname: string): { tip: Tip; el: HTMLElement } | null {
  if (tipsOff()) return null;
  const seen = seenTips();
  const modal = document.querySelector("[role='dialog'][aria-modal='true']");
  for (const tip of TIPS) {
    if (seen.has(tip.id) || (tip.path && tip.path !== pathname)) continue;
    const el = document.querySelector<HTMLElement>(tip.selector);
    if (el && visible(el) && (!modal || modal.contains(el))) return { tip, el };
  }
  return null;
}

/**
 * Tips that appear one at a time as the student explores: each screen's tips on the first visit,
 * and tips for drawers and sections the first time they open. Never blocks the page.
 */
export function Coachmarks({ enabled = import.meta.env.MODE !== "test" }: { enabled?: boolean }) {
  const { pathname } = useLocation();
  const isMobile = useIsMobile();
  const [current, setCurrent] = useState<{ tip: Tip; el: HTMLElement } | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const look = useCallback((delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCurrent((shown) => shown ?? nextTip(pathname)), delay);
  }, [pathname]);

  // A new screen: drop a tip from the last one, then wait for this one to render.
  useEffect(() => {
    if (!enabled) return;
    setCurrent(null);
    look(900);
    // Drawers, dialogs and late-loading sections bring new tips with them.
    const observer = new MutationObserver(() => look(600));
    observer.observe(document.body, { childList: true, subtree: true });
    const reset = () => look(0);
    addEventListener("gp-tips-reset", reset);
    return () => {
      observer.disconnect();
      removeEventListener("gp-tips-reset", reset);
      window.clearTimeout(timer.current);
    };
  }, [enabled, look]);

  // Keep the card beside its element; drop it if the element goes away.
  useLayoutEffect(() => {
    if (!current) return;
    const { el } = current;
    el.classList.add("tip-target");
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!el.isConnected || !visible(el)) setCurrent(null);
        else setRect(el.getBoundingClientRect());
      });
    };
    update();
    // Smooth scrolling and elements sliding back into view settle after a moment.
    const settle = window.setTimeout(update, 400);
    addEventListener("scroll", update, true);
    addEventListener("resize", update);
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      el.classList.remove("tip-target");
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      removeEventListener("scroll", update, true);
      removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [current]);

  if (!enabled || !current || !rect) return null;
  const { tip } = current;

  const pageTips = TIPS.filter((t) => t.path && t.path === tip.path);
  const step = pageTips.indexOf(tip);
  const remaining = TIPS.some((t) => t !== tip && !seenTips().has(t.id) && (!t.path || t.path === pathname) && document.querySelector(t.selector));

  const done = () => {
    markSeen(tip.id);
    setCurrent(null);
    look(350);
  };
  const skipAll = () => {
    turnTipsOff();
    setCurrent(null);
  };

  return (
    <section className={isMobile ? "tip tip-sheet" : "tip"} style={isMobile ? undefined : place(rect)} role="dialog" aria-modal="false" aria-labelledby="tip-title" aria-live="polite"
      onKeyDown={(e) => e.key === "Escape" && done()}>
      <div className="tip-head">
        <Lightbulb className="ic sm" aria-hidden />
        <span className="tip-kicker">{step >= 0 && pageTips.length > 1 ? `Tip ${step + 1} of ${pageTips.length}` : "Tip"}</span>
        <IconButton label="Close tip" bare onClick={done}>
          <X className="ic sm" aria-hidden />
        </IconButton>
      </div>
      <h2 id="tip-title">{tip.title}</h2>
      <p>{tip.body}</p>
      <div className="tip-actions">
        <Button variant="quiet" size="sm" onClick={skipAll}>Turn off tips</Button>
        <Button size="sm" onClick={done}>{remaining ? "Next" : "Got it"}</Button>
      </div>
    </section>
  );
}

/** Below the element when it fits, else above, else beside it, else pinned to the bottom right. */
function place(rect: DOMRect): CSSProperties {
  const left = Math.min(Math.max(GAP, rect.left), innerWidth - CARD_WIDTH - GAP);
  // Inside a drawer docked on the right: sit beside the drawer, not over its header.
  if (rect.left > innerWidth / 2 && rect.left > CARD_WIDTH + 2 * GAP) {
    return { top: Math.min(Math.max(rect.top, 88), innerHeight - 260), left: rect.left - CARD_WIDTH - 2 * GAP };
  }
  if (innerHeight - rect.bottom > 220) return { top: rect.bottom + GAP, left };
  if (rect.top > 260) return { bottom: innerHeight - rect.top + GAP, left };
  // A tall element: sit level with its visible top, on whichever side has room.
  const top = Math.min(Math.max(rect.top, 88), innerHeight - 260);
  if (innerWidth - rect.right > CARD_WIDTH + 2 * GAP) return { top, left: rect.right + GAP };
  if (rect.left > CARD_WIDTH + 2 * GAP) return { top, left: rect.left - CARD_WIDTH - GAP };
  return { bottom: 96, right: 24 };
}
