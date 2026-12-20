// The top of Home: the day, and the two ways to anywhere (find something, add something). Look: start.css.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useShortcut, useShortcutHint } from "@ui-sdk/react/shortcuts";
import { adminCalEventsQuery } from "@/features/cal/queries";
import { dayKey, formatTime } from "@/features/cal/time";
import type { AdminCalEvent } from "@/features/cal/types";
import { Button, DialogPresence, Icon, Menu, MenuItem, MenuPanel, MenuTrigger, TextLink } from "@/ui";
import { useMailOn } from "../waiting";
import { Finder } from "./start-finder";
import { useNow } from "./start-now";
import { HOME_EVENTS } from "./Week";
import { CLUB_ZONE } from "./week-days";

const FIND = "mod+k";
/** The shortcut keeps out of any field she is writing in, and out of Eve's chat. */
const free = () => !document.activeElement?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], .eve-dock");

export function Start() {
  const [finding, setFinding] = React.useState(false);
  const keys = useShortcutHint(FIND);
  useShortcut(FIND, () => setFinding(true), { description: "Find a person, page or event", when: free });
  return (
    <div className="ahs-top">
      <Today />
      <div className="ahs-tools">
        <Button variant="outline" className="ahs-finder" aria-haspopup="dialog" aria-keyshortcuts={keys.ariaKeyshortcuts} onClick={() => setFinding(true)}>
          <Icon name="search" className="size-4" /><span className="ahs-finder__words">Find a person, page or event</span><kbd aria-hidden className="ahs-finder__keys">{keys.text.replace("+", " ")}</kbd>
        </Button>
        <Add />
      </div>
      <DialogPresence when={finding}>{() => <Finder onClose={() => setFinding(false)} />}</DialogPresence>
    </div>
  );
}

/** What there is to make, each on the page where it is made. */
function Add() {
  const mailOn = useMailOn();
  return (
    <Menu>
      <MenuTrigger render={<Button><Icon name="plus" className="size-4" />Add</Button>} />
      <MenuPanel>
        <MenuItem icon="calendar-days" render={<Link to="/admin/events/new" />}>An event</MenuItem>
        <MenuItem icon="pencil" render={<Link to="/admin/forms" />}>A form</MenuItem>
        <MenuItem icon="workflow" render={<Link to="/admin/$section" params={{ section: "automations" }} />}>An automation</MenuItem>
        <MenuItem icon="camera" render={<Link to="/admin/$section" params={{ section: "photos" }} />}>Members’ photos</MenuItem>
        <MenuItem icon="circle-help" render={<Link to="/admin/$section" params={{ section: "question" }} />}>Next week’s question</MenuItem>
        <MenuItem icon="map-pin" render={<Link to="/admin/$section" params={{ section: "neighborhoods" }} />}>A neighborhood</MenuItem>
        {mailOn && <MenuItem icon="mail" render={<Link to="/admin/$section" params={{ section: "mail" }} />}>An email</MenuItem>}
      </MenuPanel>
    </Menu>
  );
}

/** How many days from today `e` starts, in its own time zone: 0 for today, or for one already under way. */
function daysTo(e: AdminCalEvent, now: number) {
  const on = (iso: string) => Date.parse(dayKey(iso, e.timeZone));
  return Math.max(0, (on(e.startTime) - on(new Date(now).toISOString())) / 86_400_000);
}
/** "tomorrow", "on Wednesday", "on January 6". */
function dayWords(e: AdminCalEvent, days: number) {
  if (days === 1) return "tomorrow";
  return `on ${new Date(e.startTime).toLocaleDateString("en-US", { timeZone: e.timeZone, ...(days < 7 ? { weekday: "long" } : { month: "long", day: "numeric" }) })}`;
}

/** The club's date (New York's, as the seven days below count), then what is on today, or what comes next. Only the date while the calendar is on its way or can't be read. */
function Today() {
  const now = useNow();
  const { data } = useQuery({ ...adminCalEventsQuery(HOME_EVENTS), retry: false });
  if (now === null) return <p className="ahs-day">&nbsp;</p>;
  const coming = data?.events.filter((e) => e.status !== "CANCELLED" && e.visibility !== "draft" && Date.parse(e.endTime) > now);
  return (
    <p className="ahs-day">
      <span className="ahs-day__date">{new Date(now).toLocaleDateString("en-US", { timeZone: CLUB_ZONE, weekday: "long", month: "long", day: "numeric" })}</span>
      {coming && <> <span>{onToday(coming, now)}</span></>}
    </p>
  );
}

function onToday(coming: AdminCalEvent[], now: number) {
  const first = coming[0];
  if (!first) return "Nothing is on today, and nothing is coming up.";
  const link = <TextLink look="quiet" className="ahs-day__event" to="/admin/events/$uid" params={{ uid: first.uid }}>{first.title}</TextLink>;
  const days = daysTo(first, now), time = formatTime({ iso: first.startTime, timeZone: first.timeZone, locale: "en-US" });
  if (days > 0) return <>Nothing is on today. Next is {link}, {dayWords(first, days)} at {time}.</>;
  const more = coming.filter((e) => daysTo(e, now) === 0).length - 1;
  return (
    <>
      {link} {Date.parse(first.startTime) <= now ? "is on now" : `at ${time}`}{first.goingCount > 0 && `, ${first.goingCount} going`}{more > 0 && `, and ${more} more today`}.
    </>
  );
}
