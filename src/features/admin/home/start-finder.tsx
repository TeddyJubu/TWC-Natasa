// The finder: one field over everything an admin looks for. Its lists are read only once it is open. ui-sdk's Command is
// the combobox and its listbox; what it finds, and in what order, is start-find.ts. Look: start.css.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Command, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from "@ui-sdk/react/command";
import { adminCalEventsQuery } from "@/features/cal/queries";
import { Dialog, Input, menuRowClass, QueryGate } from "@/ui";
import { adminApplicationsQuery, adminImportedMembersQuery, adminMembersQuery } from "../queries";
import { useMailOn } from "../waiting";
import { find, peopleOf, usualPages, type Goes } from "./start-find";
import { HOME_EVENTS } from "./Week";

/** What is coming (Home's own page of it, then the rest) and the last hundred there were. */
const EVENTS = [HOME_EVENTS, { tab: "upcoming", skip: HOME_EVENTS.take, take: 100 }, { tab: "past", skip: 0, take: 100 }] as const;

type Read = { data: unknown; isPending: boolean; isError: boolean; fetchStatus: string; refetch: () => Promise<unknown> };
/** Several reads as one: `reading` while any is on its way, failed if any is, and Try again asks only those. */
function together(reads: Read[]) {
  const reading = reads.some((r) => r.isPending && r.fetchStatus !== "idle");
  return {
    reading, data: reading || reads.some((r) => r.isError && r.data === undefined) ? undefined : true, isError: reads.some((r) => r.isError),
    refetch: () => Promise.all(reads.filter((r) => r.isError).map((r) => r.refetch())),
  };
}

function Goto({ goes, ...rest }: { goes: Goes } & Omit<React.ComponentProps<"a">, "href">) {
  if ("event" in goes) return <Link to="/admin/events/$uid" params={{ uid: goes.event }} {...rest} />;
  if (goes.page === "account") return <Link to="/admin" hash="your-profile" {...rest} />;
  if (goes.page === "forms") return <Link to="/admin/forms" {...rest} />;
  return <Link to="/admin/$section" params={{ section: goes.page }} search={goes.q ? { q: goes.q } : {}} {...rest} />;
}

export function Finder({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = React.useState("");
  const mailOn = useMailOn();
  const members = useQuery(adminMembersQuery), imported = useQuery(adminImportedMembersQuery), applications = useQuery(adminApplicationsQuery);
  const calendar = useQueries({ queries: EVENTS.map((page) => ({ ...adminCalEventsQuery(page), retry: false })) });
  const people = React.useMemo(() => peopleOf(members.data, imported.data, applications.data), [members.data, imported.data, applications.data]);
  const typed = query.trim() !== "";
  const groups = typed ? find(query, { people, events: calendar.flatMap((c) => c.data?.events ?? []), mailOn }) : usualPages();
  const who = together([members, imported, applications]), what = together(calendar);
  const reading = who.reading || what.reading;
  return (
    <Dialog size="lg" title="Find" onClose={onClose}>
      {/* Escape closes it whatever is typed, where Command alone would only empty the field. */}
      <Command
        className="ahs-find" filter={false} query={query} status={reading ? "loading" : "idle"} onAction={onClose}
        onQueryChange={(next, { reason }) => (reason === "escape-key" ? onClose() : setQuery(next))}
      >
        <CommandInput aria-label="Find a person, page or event" placeholder="A name, an event or a page" render={<Input autoComplete="off" spellCheck={false} maxLength={200} />} />
        <div className="ahs-find__found">
          <CommandList>
            {groups.map((g) => (
              <CommandGroup key={g.label} className="ahs-find__group">
                <CommandGroupLabel className="ahs-find__label">{g.label}</CommandGroupLabel>
                {g.hits.map((h) => (
                  <CommandItem key={h.key} value={h.key} className={menuRowClass("ahs-find__row")} render={<Goto goes={h.goes} />}>
                    <span>{h.name}</span>{h.note && <small>{h.note}</small>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          {/* Never "nothing" while a list is still on its way, or didn’t come. */}
          {!reading && !who.isError && !what.isError && <CommandEmpty className="ahs-find__none">Nothing matches “{query.trim()}”. Try part of a name, or an email address.</CommandEmpty>}
          {typed && <QueryGate query={who} what="people">{null}</QueryGate>}
          {typed && <QueryGate query={what} what="events">{null}</QueryGate>}
        </div>
      </Command>
    </Dialog>
  );
}
