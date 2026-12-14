import * as React from "react";
import { cn } from "@/index";
import { mainButton, ring } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";

/**
 * /account's save bar: white with the canvas’s hard shadow at the foot of the page column that is only there when there is something to
 * say — unsaved changes (Discard, Preview, Save), a save in flight, a failed save, or "saved" for a moment after
 * one. Otherwise it is inert and out of sight (`app-savebar`), so a page with nothing to save shows no Save button.
 * Save submits `formId`, so every profile input (joined with `form=`) is validated natively. The status sits
 * outside the bar and stays mounted: it is the live region. While open it gives the page its height (`--twc-savebar-h`,
 * read by the page's `scroll-padding-bottom` in twc.css), so a focused field never scrolls under it, however it wraps.
 */
export function SaveActions({ formId, dirty, pending, saved, error, onSubmit, onDiscard, onPreview }: {
  formId: string; dirty: boolean; pending: boolean; saved: boolean; error: string | null;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; onDiscard: () => void; onPreview: () => void;
}) {
  const open = dirty || pending || saved || !!error;
  const status = pending ? "Saving…" : dirty ? "Unsaved changes" : saved ? "All changes saved" : "";
  const bar = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = bar.current, root = document.documentElement;
    if (!open || !el || typeof ResizeObserver === "undefined") return;
    // Its own height, the 12px it sits above the window's foot and 12px of air.
    const measure = () => root.style.setProperty("--twc-savebar-h", `${Math.ceil(el.getBoundingClientRect().height) + 24}px`);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => { watch.disconnect(); root.style.removeProperty("--twc-savebar-h"); };
  }, [open]);
  return (
    <div className="pointer-events-none sticky bottom-3 z-10 col-span-full">
      <p role="status" className="sr-only">{status}</p>
      <div ref={bar} inert={!open} className="app-savebar air-savebar pointer-events-auto">
        {error && <p role="alert" className="w-full text-sm text-danger">{error}</p>}
        <form id={formId} onSubmit={onSubmit} className="contents">
          <span aria-hidden className="air-saved">
            <i className={cn((dirty || pending) && "air-saved--dirty")}><Icon name={dirty || pending ? "pencil" : "check"} /></i>
            {status}
          </span>
          {(dirty || pending) && (
            <>
              <button type="button" onClick={onDiscard} disabled={pending} className={cn("air-link sm:mr-1.5", ring)}>
                Discard<span className="sr-only"> changes</span>
              </button>
              <button type="button" onClick={onPreview} className={cn("air-btn air-btn--line", ring)}>
                <Icon name="eye" /><span>Preview<span className="sr-only sm:not-sr-only"> card</span></span>
              </button>
              <button type="submit" disabled={pending} className={mainButton}>
                {pending ? "Saving…" : <>Save changes <Icon name="arrow-right" /></>}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
