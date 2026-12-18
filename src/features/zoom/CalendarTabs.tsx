// The members' two calendars as link tabs: the events at /calendar and the Zooms at /zoom (DESIGN.md "Zoom calendar").
import { TabLink, TabLinks } from "@/ui";

const TABS = [{ to: "/calendar", label: "Events" }, { to: "/zoom", label: "Zooms" }] as const;

/** `className` places the row (on /calendar it shares a line with the month's buttons); alone, it keeps its space below. */
export function CalendarTabs({ page, className = "mb-5 sm:mb-8" }: { page: (typeof TABS)[number]["to"]; className?: string }) {
  return (
    <TabLinks label="Calendars" name="calendars" className={className}>
      {TABS.map(({ to, label }) => <TabLink key={to} to={to} current={to === page}>{label}</TabLink>)}
    </TabLinks>
  );
}
