// An automation's status as the admin pages show it, and its counts in a line: shared by the list's cards and the
// builder's summary.
import { Chip, type ChipTone } from "@/app/layout/app-ui";
import type { AutomationStatus, AutomationSummary } from "./types";

const TONE: Record<AutomationStatus, ChipTone> = { draft: "pending", on: "open", off: "muted" };
const WORD: Record<AutomationStatus, string> = { draft: "Draft", on: "On", off: "Off" };

/** Draft (butter: waiting on you), On (lime) or Off (the closed pill). */
export function StatusChip({ status }: { status: AutomationStatus }) {
  return <Chip look="tag" tone={TONE[status]}>{WORD[status]}</Chip>;
}

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** One count, never split from its words: a narrow card breaks the line at the dots, not inside "0 / emails sent". */
const Whole = ({ children }: { children: string }) => <span className="whitespace-nowrap">{children}</span>;

/** "2 active runs · 10 finished · 14 emails sent". */
export function CountLine({ a }: { a: Pick<AutomationSummary, "active" | "finished" | "emails"> }) {
  // One span, so a flex parent (the builder's summary) keeps it one line of text.
  return <span><Whole>{n(a.active, "active run", "active runs")}</Whole> · <Whole>{`${a.finished} finished`}</Whole> · <Whole>{n(a.emails, "email sent", "emails sent")}</Whole></span>;
}
