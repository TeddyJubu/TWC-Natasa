import * as React from "react";
import { Toast } from "./toast";

/** Long enough to read: 4 seconds, and more for a sentence. */
const showFor = (message: string) => Math.max(4000, message.length * 70);
/** A little past the pill's way out (`--ui-dur`), so it never empties while it is still leaving. */
const GONE_MS = 400;

/**
 * One short-lived message per page: `const { toast, toastNode } = useToast()`, render `toastNode` once, and call
 * `toast("Link copied", { done: true })`. A new one takes the last one's place.
 */
export function useToast() {
  const [note, setNote] = React.useState({ message: "", turn: 0, open: false, done: false });
  const timers = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const toast = React.useCallback((message: string, { done = false }: { done?: boolean } = {}) => {
    clear();
    setNote((was) => ({ message, turn: was.turn + 1, open: true, done }));
    const ms = showFor(message);
    timers.current = [
      setTimeout(() => setNote((was) => ({ ...was, open: false })), ms),
      setTimeout(() => setNote((was) => ({ ...was, message: "" })), ms + GONE_MS),
    ];
  }, []);
  React.useEffect(() => clear, []);
  return { toast, toastNode: <Toast {...note} /> };
}
