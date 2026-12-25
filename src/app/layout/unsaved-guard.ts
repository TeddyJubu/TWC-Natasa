import * as React from "react";
import { useBlocker } from "@tanstack/react-router";
import { askConfirm } from "./confirm";
import { holdUnsavedWork } from "./unsaved-work";

/**
 * Asks before unsaved work is dropped (audit A-48), for every editor alike: a link to another page asks in the shell's
 * confirm dialog and goes only on Leave (Stay, Escape or a click outside keep her here with her draft); closing or
 * reloading the tab gets the browser's own prompt. A move that keeps the page (its own tabs, search or hash) never asks,
 * except where `moves` says it drops the draft too (an editor opened by the address, so Back closes it).
 * `saving` is a save already on its way (a field that saves itself as she leaves it, which the click on the link did):
 * it is waited for, and she is asked only if something is still unsaved after it (never when it answers `true`: saved, whether or
 * not the editor is still there to say so).
 * `what` completes "Your unsaved changes to … will be lost." While dirty it also counts as the page's unsaved work (Eve's cards warn).
 */
export function useUnsavedGuard(dirty: boolean, what: string, moves?: (current: Record<string, unknown>, next: Record<string, unknown>) => boolean, saving?: () => Promise<unknown> | undefined) {
  const now = React.useRef(dirty);
  React.useEffect(() => { now.current = dirty; }, [dirty]);
  React.useEffect(() => (dirty ? holdUnsavedWork() : undefined), [dirty]);
  useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      if (current.pathname === next.pathname && !moves?.(current.search, next.search)) return false;
      const out = saving?.();
      if (out) {
        if ((await out) === true) return false;
        await new Promise((drawn) => setTimeout(drawn)); // the answer is laid under the draft by then
        if (!now.current) return false;
      }
      return !(await askConfirm(`Leave this page? Your unsaved changes to ${what} will be lost.`, "Leave", true, "Stay"));
    },
    enableBeforeUnload: dirty,
    disabled: !dirty,
  });
}
