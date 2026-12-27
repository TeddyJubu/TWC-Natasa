// The feed's wording: when a post went up, and who loved it. Dates are New York days, wherever the reader is.
const TZ = "America/New_York";
const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ }); // 2026-11-11
const daysBetween = (a: Date, b: Date) => Math.round((Date.parse(day(b)) - Date.parse(day(a))) / 86_400_000);

/** "Just now", "12 m", "3 h", then by New York day: "Yesterday", "Monday" (this week), "Nov 3", "Nov 3, 2025". */
export function postedAgo(iso: string, now = new Date()): string {
  const then = new Date(iso);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  const days = daysBetween(then, now);
  if (days <= 1) return "Yesterday";
  if (days < 7) return then.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
  const sameYear = then.toLocaleDateString("en-US", { year: "numeric", timeZone: TZ }) === now.toLocaleDateString("en-US", { year: "numeric", timeZone: TZ });
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: TZ });
}

/** The full moment, for a `<time>`'s title: "Wednesday, November 11, 2026 at 3:04 PM". */
export const postedAt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { dateStyle: "full", timeStyle: "short", timeZone: TZ });

/** "You, Cara and 21 others liked this": her first, then up to two named others; never a name the server didn't send. */
export function lovedLine(loves: number, loved: boolean, lovedBy: string[]): string {
  const names = [...(loved ? ["You"] : []), ...lovedBy].slice(0, 2);
  if (names.length === 0) return `${loves} ${loves === 1 ? "member" : "members"} liked this`;
  const others = loves - names.length;
  return others > 0 ? `${names.join(", ")} and ${others} ${others === 1 ? "other" : "others"} liked this` : `${names.join(" and ")} liked this`;
}

/** "3 days left", "5 hours left", "12 minutes left". */
export function timeLeft(closes: string, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((Date.parse(closes) - now) / 60_000));
  const [n, unit] = minutes > 36 * 60 ? [Math.round(minutes / 1440), "day"] : minutes > 90 ? [Math.round(minutes / 60), "hour"] : [minutes, "minute"];
  return `${n} ${unit}${n === 1 ? "" : "s"} left`;
}

/** "Hana" of "Hana Volkova". */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
