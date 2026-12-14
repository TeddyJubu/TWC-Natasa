// The members' two calendars as link tabs: the events at /calendar and the Zooms at /zoom (DESIGN.md "Zoom calendar").
import { TabLink, TabLinks } from "@/ui";

const TABS = [{ to: "/calendar", label: "Events" }, { to: "/zoom", label: "Zooms" }] as const;

export function CalendarTabs({ page }: { page: (typeof TABS)[number]["to"] }) {
  return (
    <TabLinks label="Calendars" name="calendars" className="mb-5 sm:mb-8">
      {TABS.map(({ to, label }) => <TabLink key={to} to={to} current={to === page}>{label}</TabLink>)}
    </TabLinks>
  );
}
