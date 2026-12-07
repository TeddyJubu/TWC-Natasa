import * as React from "react";
import { Toast } from "./ui";

/** One short-lived message per page: `const { toast, toastNode } = useToast()`, then render `toastNode`. */
export function useToast() {
  const [message, setMessage] = React.useState("");
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const toast = React.useCallback((next: string) => {
    setMessage(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(""), 4000);
  }, []);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const toastNode = <Toast message={message} />;
  return { toast, toastNode };
}
