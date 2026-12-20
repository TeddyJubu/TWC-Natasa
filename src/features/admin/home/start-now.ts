// The time as Home tells it: a clock that keeps an open tab honest, and "2 hours ago" in plain words.
import * as React from "react";

/** Now, again each minute, so a page left open all day still names the right one; null until the page is the browser's. */
export function useNow(): number | null {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
const some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"} ago`;

/** "Just now", "2 hours ago", "yesterday", "3 days ago", then the date; "" for a time that isn't one. */
export function ago(iso: string, now: number): string {
  const at = Date.parse(iso), past = now - at;
  if (Number.isNaN(at)) return "";
  if (past < MINUTE) return "just now";
  if (past < HOUR) return some(Math.floor(past / MINUTE), "minute");
  if (past < DAY) return some(Math.floor(past / HOUR), "hour");
  const days = Math.round((midnight(now) - midnight(at)) / DAY); // rounded: a day the clocks change is 23 or 25 hours
  if (days < 7) return days === 1 ? "yesterday" : some(days, "day");
  const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year });
}
