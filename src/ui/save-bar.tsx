// SaveBar: what an editor's unsaved work is doing, and the buttons that decide it. Look and motion: save-bar.css.
import * as React from "react";
import { cn } from "@/index";
import { Spinner, Tick } from "./button";
import { Icon } from "./icon";
import { useSavebarHeight } from "./use-savebar-height";

/** `rest` is nothing to save, `dirty` unsaved changes, then `saving`, `saved`, or `failed` with what went wrong. */
export type SaveState = "rest" | "dirty" | "saving" | "saved" | "failed";

/** The bar's mark: a pencil, a spinner, a check that draws itself, or a "!". */
function SaveMark({ state }: { state: SaveState }) {
  return (
    <i aria-hidden className="ui-save-mark" data-state={state}>
      <span key={state}>{state === "saving" ? <Spinner /> : state === "saved" ? <Tick /> : state === "failed" ? "!" : <Icon name="pencil" />}</span>
    </i>
  );
}

/** How long "Saved" stays up at the foot before the bar goes back to the form's end. */
const SAVED_MS = 4000;

export type SaveBarProps = {
  state: SaveState;
  /** What the mark says in words: "Unsaved changes", "Saving…", "All changes saved". */
  status?: string;
  /** Why it wasn't saved; shown in the danger colour and read out at once. */
  error?: React.ReactNode;
  /**
   * `float` is a page's bar (/account): out of sight and out of reach at `rest`, then it rises to the window's foot. Two
   * open at once stack in page order, the later one at the foot (`useFloatStack`), so neither covers the other.
   * `foot` ends a form: from lg it sticks to the window's foot; below lg it rests at the form's end, and floats above
   * Eve's button only while it has something to say. `end` ends a form and never floats.
   */
  place?: "float" | "foot" | "end";
  /** At the foot of a card that has its own edge: the bar is a hairline over the card's last row, not a sheet. */
  flush?: boolean;
  /** On the status, for focus after the button that was pressed is gone. */
  statusRef?: React.Ref<HTMLParagraphElement>;
  /** On the status, for a button's `aria-describedby` (why Save can't be pressed yet). */
  statusId?: string;
  className?: string;
  /** The buttons: discard first, save last. */
  children?: React.ReactNode;
};

export function SaveBar(props: SaveBarProps) {
  if (props.place === "float") return <FloatBar {...props} />;
  if (props.place !== "end") return <FootBar {...props} />;
  const { state, status, error, statusRef, statusId, className, children } = props;
  return <Bar {...{ state, status, error, statusRef, statusId }} className={cn("ui-savebar--end", className)} live>{children}</Bar>;
}

function Bar({ state, status, error, statusRef, statusId, className, children, live, ref, ...rest }: Omit<SaveBarProps, "place" | "flush"> & { live?: boolean; inert?: boolean; "data-floats"?: true; "data-away"?: true; ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div {...rest} ref={ref} className={cn("ui-savebar", className)} data-state={state}>
      {error && <div className="ui-savebar__error"><SaveMark state="failed" /><p role="alert" className="min-w-0">{error}</p></div>}
      {(!error || !live) && status && (
        <p ref={statusRef} id={statusId} tabIndex={statusRef ? -1 : undefined} {...(live ? { role: "status" } : { "aria-hidden": true })} className="ui-savebar__status">
          {state !== "rest" && state !== "failed" && <SaveMark state={state} />}<span>{status}</span>
        </p>
      )}
      {children && <div className="ui-savebar__acts">{children}</div>}
    </div>
  );
}

/** A little past the bar's way out (`--ui-dur-fast`). */
const GONE_MS = 400;
/** Between two bars stacked at the window's foot. */
const STACK_GAP = 8;

/** The floating bars open now: each is lifted by the height of every one after it in the page, so they stack. */
const floats = new Set<{ bar: HTMLElement; strip: HTMLElement }>();

function restack() {
  const open = [...floats].filter((f) => f.bar.isConnected)
    .sort((a, b) => (a.strip.compareDocumentPosition(b.strip) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  let below = 0;
  for (const f of open.reverse()) {
    f.strip.style.setProperty("--ui-float-below", `${below}px`);
    below += Math.ceil(f.bar.getBoundingClientRect().height) + STACK_GAP;
  }
  // The page's scroll-padding-bottom (save-bar.css): every open bar, the 12px they sit above the window's foot and 12px of air.
  const root = document.documentElement;
  if (open.length) root.style.setProperty("--twc-savebar-h", `${below - STACK_GAP + 24}px`);
  else root.style.removeProperty("--twc-savebar-h");
}

/** While `on`, the bar joins the stack at the window's foot and the page's scroll padding counts it, however it wraps. */
function useFloatStack(bar: React.RefObject<HTMLElement | null>, strip: React.RefObject<HTMLElement | null>, on: boolean) {
  React.useEffect(() => {
    const entry = bar.current && strip.current ? { bar: bar.current, strip: strip.current } : null;
    if (!on || !entry || typeof ResizeObserver === "undefined") return undefined;
    floats.add(entry);
    restack();
    const watch = new ResizeObserver(restack);
    watch.observe(entry.bar);
    return () => {
      watch.disconnect();
      floats.delete(entry);
      entry.strip.style.removeProperty("--ui-float-below");
      restack();
    };
  }, [bar, strip, on]);
}

/**
 * Closing, it keeps what it last said until it is out of sight, as a picture only: the buttons themselves go at once (the
 * `key`), so focus moves on from the one that was pressed. The live region is outside it, since it is inert when closed.
 * It hides by its own `data-away`, never by `[inert]`: a dialog over the page makes the bar inert too (its status is a
 * live region, which ui-sdk keeps reachable, so the bar beside it is walled off on its own), and a bar that hid then
 * would be invisible when the dialog closes, so focus could not come back to the Preview that opened it (ACC-05).
 */
function FloatBar(props: SaveBarProps) {
  const open = props.state !== "rest";
  const ref = React.useRef<HTMLDivElement>(null);
  const strip = React.useRef<HTMLDivElement>(null);
  const [last, setLast] = React.useState<SaveBarProps | null>(open ? props : null);
  if (open && last !== props) setLast(props);
  React.useEffect(() => {
    if (open) return undefined;
    const t = setTimeout(() => setLast(null), GONE_MS);
    return () => clearTimeout(t);
  }, [open]);
  const { state, status, error, children } = open ? props : last ?? props;
  useFloatStack(ref, strip, open);
  return (
    <div ref={strip} className={cn("ui-savebar-strip pointer-events-none sticky z-10", props.className)}>
      <p role="status" className="sr-only">{open ? props.status : ""}</p>
      <Bar {...{ state, status }} error={open && error} ref={ref} inert={!open} data-away={!open || undefined} className="app-savebar pointer-events-auto">
        <div key={open ? "live" : "leaving"} aria-hidden={!open || undefined} className="contents">{children}</div>
      </Bar>
    </div>
  );
}

function FootBar({ state, status, error, statusRef, statusId, flush, className, children }: SaveBarProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [fresh, setFresh] = React.useState(false);
  const saved = state === "saved";
  React.useEffect(() => {
    if (!saved) return undefined;
    setFresh(true);
    const rest = setTimeout(() => setFresh(false), SAVED_MS);
    return () => { clearTimeout(rest); setFresh(false); };
  }, [saved]);
  const floats = (state !== "rest" && !saved) || fresh;
  useSavebarHeight(ref, floats, (el) => el.offsetHeight + (parseFloat(getComputedStyle(el).bottom) || 0) + 12);
  return (
    <Bar {...{ state, status, error, statusRef, statusId }} ref={ref} live data-floats={floats || undefined} className={cn("air-formbar", flush && "ui-savebar--flush", className)}>
      {children}
    </Bar>
  );
}
