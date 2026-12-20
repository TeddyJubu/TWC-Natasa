// What the site does on its own: the mail going out, the automations, Gmail and the calendar, each a line that says
// first whether it is working. A fault says what it means and where to go. Look: foot.css.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { adminCalEventsQuery } from "@/features/cal/queries";
import { Icon, QueryGate, TextLink } from "@/ui";
import { adminHomeQuery } from "../queries";
import { Block } from "./block";
import type { HomeRunning } from "./home";
import { HOME_EVENTS } from "./Week";

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One thing that runs: how it is, then its figure. `wrong` is what a fault means for the club, and where to go about it. */
function Runs({ state, figure, wrong }: { state: string; figure?: string | false; wrong?: React.ReactNode }) {
  return (
    <li className="ahf-run" data-wrong={wrong ? "" : undefined}>
      <Icon name={wrong ? "octagon-alert" : "check"} />
      <div>
        <p><b>{state}</b>{figure && <> {figure}</>}</p>
        {wrong && <p className="ahf-run__wrong">{wrong}</p>}
      </div>
    </li>
  );
}

function Email({ waiting, failedDay, stuck }: HomeRunning["outbox"]) {
  const queue = waiting ? `${waiting} waiting.` : "Nothing waiting.";
  // `stuck` is also true for a day after a failure, so a failure is told as one; what is left is mail that waits too long.
  if (failedDay) {
    return <Runs state={`${some(failedDay, "email")} failed in the last day.`} figure={queue}
      wrong={<>The site tried more than once, then gave up. <TextLink to="/admin/$section" params={{ section: "activity" }} search={{ q: "gave up sending" }}>See what failed</TextLink></>} />;
  }
  if (stuck) {
    return <Runs state="Email is held up." figure={queue}
      wrong={<>Some of it has waited more than 15 minutes. The site keeps trying; if this stays, tell whoever looks after it. <TextLink to="/admin/$section" params={{ section: "activity" }}>Open Admin activity</TextLink></>} />;
  }
  return <Runs state="Email is going out." figure={queue} />;
}

function Automations({ on, draft, emails7 }: HomeRunning["automations"]) {
  if (on) return <Runs state={on === 1 ? "1 automation is on." : `${on} automations are on.`} figure={`${some(emails7, "email")} in the last 7 days.`} />;
  return <Runs state="No automations are on." figure={draft > 0 && `${some(draft, "draft")}.`} />;
}

export function Running() {
  const home = useQuery(adminHomeQuery);
  const calendar = useQuery({ ...adminCalEventsQuery(HOME_EVENTS), retry: false });
  return (
    <Block id="home-running" title="Running on its own">
      <QueryGate query={home} what="how the site is running" rows={2}>
        {({ running: r }) => (
          <ul className="ahf-runs">
            <Email {...r.outbox} />
            <Automations {...r.automations} />
            {r.gmail === "connected" && <Runs state="Gmail is connected." />}
            {r.gmail === "disconnected" && <Runs state="Gmail isn’t connected."
              wrong={<>The club’s mail can’t be read or answered on this site. <TextLink to="/admin/$section" params={{ section: "mail" }}>Connect it on Mail</TextLink></>} />}
          </ul>
        )}
      </QueryGate>
      {/* Its own read, so it is told even when the figures above can't be. */}
      {(calendar.isError || calendar.data) && (
        <ul className="ahf-runs">
          {calendar.isError
            ? <Runs state="The calendar can’t be reached." wrong={<>Events and RSVPs may not show or save until it answers. <TextLink to="/admin/$section" params={{ section: "events" }}>Open Events</TextLink></>} />
            : <Runs state="The calendar is connected." figure={calendar.data!.total ? `${some(calendar.data!.total, "event")} coming up.` : "Nothing coming up."} />}
        </ul>
      )}
    </Block>
  );
}
