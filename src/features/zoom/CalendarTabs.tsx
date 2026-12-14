// The members' two calendars as link tabs: the events at /calendar and the Zooms at /zoom (DESIGN.md "Zoom calendar").
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";

const TABS = [{ to: "/calendar", label: "Events" }, { to: "/zoom", label: "Zooms" }] as const;

export function CalendarTabs({ page }: { page: (typeof TABS)[number]["to"] }) {
  return (
    <nav aria-label="Calendars" className="mb-5 flex flex-wrap gap-x-5 border-b border-air-line sm:mb-8">
      {TABS.map(({ to, label }) => (
        <Link
          key={to} to={to} aria-current={to === page ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex min-h-11 min-w-11 items-center justify-center border-b-2 px-0.5 text-sm transition-colors duration-150 motion-reduce:transition-none", ring,
            to === page ? "border-ink font-semibold text-ink" : "border-transparent font-medium text-app-muted hover:text-ink",
          )}
        >{label}</Link>
      ))}
    </nav>
  );
}
