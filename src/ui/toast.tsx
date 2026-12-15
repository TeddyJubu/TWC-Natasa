// Toast, DoneNote and CopyButton: the short words that say something worked. Look and motion: toast.css.
import * as React from "react";
import { cn } from "@/index";
import { Button, Tick } from "./button";
import type { ButtonLook } from "./button-class";

/**
 * The pill at the foot of the window; a page shows one with `useToast()` (use-toast.tsx), never by itself. Always on
 * the page, so a screen reader hears each message; `absolute`, so the empty box takes no gap in a row of buttons. `turn`
 * changes with every message, so the same words said twice arrive, and are read, twice.
 */
export function Toast({ message, turn = 0, open = !!message, done }: { message: string; turn?: number; open?: boolean; done?: boolean }) {
  return (
    <div role="status" aria-live="polite" className="absolute">
      <p className="twc-toast" data-open={open ? "" : undefined}>
        {message && <span key={turn} className="twc-toast__words">{done && <Tick />}<span>{message}</span></span>}
      </p>
    </div>
  );
}

/**
 * "Saved" beside the button that saved it. Keep it on the page and turn `show` on and off: the words are read out as
 * they arrive, with a check that draws itself. While it has nothing to say it takes no room, the row's gap included.
 */
export function DoneNote({ show, className, children, ref }: { show: boolean; className?: string; children: React.ReactNode; ref?: React.Ref<HTMLSpanElement> }) {
  return (
    <span ref={ref} role="status" tabIndex={ref ? -1 : undefined} className={cn("ui-note", !show && "ui-note--none", className)}>
      {show && <span className="ui-note__words"><Tick /><span>{children}</span></span>}
    </span>
  );
}

const COPIED_MS = 2400;

/**
 * Copies `value`, then says "Copied" on itself for a moment with a check; its width never changes. `failed` is what to
 * say beside it when the browser refuses (with the words to copy by hand); without it the button just stays as it was.
 */
export function CopyButton({ value, failed, children, variant = "outline", size = "compact", className }: ButtonLook & {
  value: string | (() => string); failed?: string; className?: string; children: React.ReactNode;
}) {
  const [at, setAt] = React.useState<{ state: "idle" | "copied" | "failed"; turn: number }>({ state: "idle", turn: 0 });
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    const say = (state: "copied" | "failed") => setAt((was) => ({ state, turn: was.turn + 1 }));
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(typeof value === "function" ? value() : value);
      say("copied");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setAt((was) => ({ ...was, state: "idle" })), COPIED_MS);
    } catch {
      say("failed");
    }
  };
  const copied = at.state === "copied";
  return (
    <>
      <Button variant={variant} size={size} className={className} onClick={() => void copy()}>
        <span className="ui-swap">
          <span data-off={copied || undefined}>{children}</span>
          <span aria-hidden data-off={!copied || undefined}>{copied && <Tick key={at.turn} />}Copied</span>
        </span>
      </Button>
      <span role="status" className={at.state === "failed" && failed ? "ui-note" : "sr-only"}>
        {copied ? <span key={at.turn}>Copied</span> : at.state === "failed" && failed}
      </span>
    </>
  );
}
