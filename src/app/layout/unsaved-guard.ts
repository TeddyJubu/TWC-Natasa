import * as React from "react";
import { useBlocker } from "@tanstack/react-router";
import { askConfirm } from "./confirm";
import { holdUnsavedWork } from "./unsaved-work";

/**
 * Asks before unsaved work is dropped (audit A-48), for every editor alike: a link to another page asks in the shell's
 * confirm dialog and goes only on Leave (Stay, Escape or a click outside keep her here with her draft); closing or
 * reloading the tab gets the browser's own prompt. A move that keeps the page (its own tabs, search or hash) never asks.
 * `what` completes "Your unsaved changes to … will be lost." While dirty it also counts as the page's unsaved work (Eve's cards warn).
 */
export function useUnsavedGuard(dirty: boolean, what: string) {
  React.useEffect(() => (dirty ? holdUnsavedWork() : undefined), [dirty]);
  useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      if (current.pathname === next.pathname) return false;
      return !(await askConfirm(`Leave this page? Your unsaved changes to ${what} will be lost.`, "Leave", true, "Stay"));
    },
    enableBeforeUnload: dirty,
    disabled: !dirty,
  });
}
