// /admin/zoom: members' requests to host one of the club's Zooms (docs/agents/cal-events.md). An admin confirms one with
// the day it settled on (or none yet), declines it, or changes or takes back a confirmed one; the member is emailed
// each time. Confirming adds nothing to the events calendar: the link to Events' new-event page is there for that.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Field, FormAlert, Input, LoadError, Loading, TextLink } from "@/ui";
import { Card, Chip, MailTo } from "@/app/layout/app-ui";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { askConfirm } from "@/app/layout/confirm";
import { errorMessage } from "@/features/account/helpers";
import { useKept } from "@/features/admin/kit-shared";
import { useDayField } from "./day-field";
import { adminZoomHostsQuery, useDecideZoomHost } from "./queries";
import { dayName, monthName, monthSpan, rivalsOf, wishOf, zoomNotes, zoomToday, ZOOM_TIER, type AdminZoomHost } from "./zoom";

/** Her request's state on its chip, worded as every other admin chip is (Pending, Approved). */
const STATUS_LABEL = { requested: "Requested", confirmed: "Confirmed", declined: "Declined" } as const;

const meta = "text-[13px]/[1.5] text-app-muted";

export function ZoomHostsPanel() {
  const query = useQuery(adminZoomHostsQuery);
  const list = query.data;
  // Here and not in the row: a refusal often means another admin has answered, and the row it belongs to then moves or goes.
  const decided = useDecideZoomHost();
  // An answer moves the request to another list and its buttons go: focus follows it, to its name (MEM-1).
  const land = useFocusLanding();
  const decide = {
    ...decided,
    mutate: ((answer, options) => decided.mutate(answer, {
      ...options,
      onSettled: (...args) => {
        options?.onSettled?.(...args);
        // Drawn where it was until the list comes back with the answer: only the name in its new place keeps the focus.
        land(() => {
          const name = document.getElementById(`zoom-${answer.id}`);
          return name ? (args[1] || name.dataset.status === answer.status ? name : null) : document.getElementById("main");
        });
      },
    })) as typeof decided.mutate,
  };
  const refused = decide.isError ? { id: decide.variables.id, message: errorMessage(decide.error) } : null;
  const groups: [string, AdminZoomHost[]][] = list ? [
    ["Waiting on you", list.filter((z) => z.status === "requested")],
    ["Confirmed", list.filter((z) => z.status === "confirmed" && !z.past)],
    ["Past and declined", list.filter((z) => z.status === "declined" || (z.status === "confirmed" && z.past))],
  ] : [];
  return (
    <Card id="zoom" title="Zoom hosts" subtitle={<>Confirming doesn’t add an event. <TextLink to="/admin/events/new">Add the event in Events</TextLink> when you’re ready.</>}>
      {query.isError && <LoadError message={list ? "We couldn’t load the latest Zoom requests right now." : "We couldn’t load Zoom requests right now."} error={query.error} onRetry={() => query.refetch()} />}
      {refused && !list?.some((z) => z.id === refused.id) && <FormAlert className="mt-4">{refused.message}</FormAlert>}
      {!list ? (query.isError ? null : <Loading className="py-4">Loading Zoom requests…</Loading>)
        : list.length === 0 ? <p className="py-4 text-[15px] text-app-muted">No one has asked to host a Zoom yet. Members ask on <TextLink to="/zoom">the Zoom calendar</TextLink>.</p>
        : groups.filter(([, rows]) => rows.length > 0).map(([title, rows]) => (
          <section key={title} aria-label={title}>
            <h3 className="pt-5 font-display text-lg text-ink">{title}</h3>
            <ul className="divide-y divide-app-rule">{rows.map((z) => <li key={z.id}><Request z={z} decide={decide} refused={refused?.id === z.id ? refused.message : null} rivals={rivalsOf(z, list)} /></li>)}</ul>
          </section>
        ))}
    </Card>
  );
}

type Decide = Pick<ReturnType<typeof useDecideZoomHost>, "isPending" | "variables" | "mutate">;

/** One request: who and what, the day she'd like, and the answer. `rivals`: others standing for the same month. */
function Request({ z, rivals, decide, refused }: { z: AdminZoomHost; rivals: number; decide: Decide; refused: string | null }) {
  const confirmed = z.status === "confirmed";
  const month = monthName(z.month);
  return (
    <article aria-labelledby={`zoom-${z.id}`} className="flex flex-col gap-3.5 py-5">
      {/* On phones the chip is always under the words, as on Headshot bookings, never beside only the short ones. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 max-sm:flex-col max-sm:justify-start">
        <div className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
          <h4 id={`zoom-${z.id}`} data-status={z.status} tabIndex={-1} className="outline-none text-base font-medium text-ink">{z.name}, {month}</h4>
          <p className="text-[15px]/[1.45] text-ink">{z.topic}</p>
          <p className={meta}><MailTo email={z.email} />{z.tier && ` · ${ZOOM_TIER[z.tier] ?? z.tier}`}</p>
          <p className={meta}>{confirmed ? dayName(z.date, z.time) ?? "Day to be set" : wishOf(z)}</p>
          {z.note && <p className="mt-1 text-sm whitespace-pre-line text-ink">{z.note}</p>}
          {zoomNotes(z, rivals).map((note) => <p key={note} className={meta}>{note}</p>)}
        </div>
        <Chip tone={confirmed ? "ok" : z.status === "requested" ? "pending" : "no"}>{STATUS_LABEL[z.status]}</Chip>
      </div>
      {refused && <FormAlert>{refused}</FormAlert>}
      <ZoomAnswer z={z} decide={decide} />
    </article>
  );
}

/** The day and time a confirm needs, then Confirm and Decline (or Save the day and Take back): its request's, and Home's. */
export function ZoomAnswer({ z, decide }: { z: AdminZoomHost; decide: Decide }) {
  const id = React.useId();
  const [day, setDay] = useKept<{ date: string; time: string } | null>(`zoom-day-${z.id}`, null); // on Home, while she looks at another line
  const confirmed = z.status === "confirmed";
  const today = zoomToday();
  const span = monthSpan(z.month);
  // A day she asked for that has gone by since is never filled in: the server refuses it.
  const held = confirmed ? { date: z.date ?? "", time: z.time ?? "" } : (z.preferredDate ?? "") < today ? { date: "", time: "" } : { date: z.preferredDate ?? "", time: z.preferredTime ?? "" };
  const { date, time } = day ?? held;
  const moved = date !== held.date || time !== held.time;
  const month = monthName(z.month);
  const dayField = useDayField(date, () => setDay({ date: "", time: "" }));
  const canConfirm = !z.past && z.active;
  const when = dayName(date || null, time || null);
  const answer = async (status: "confirmed" | "declined") => {
    const question = status === "declined"
      ? (confirmed ? `Take back ${z.name}’s ${month} Zoom? It leaves the Zoom calendar and we email her.` : `Decline ${z.name}’s request for ${month}? We email her.`)
      : confirmed ? `Change the day of ${z.name}’s ${month} Zoom? It will be ${when ?? "open again"}, and we email her.`
      : `Confirm ${z.name} to host in ${month}? ${when ? `The day is ${when}.` : "No day is set yet."} Members see her name and topic, and we email her.`;
    const label = status === "declined" ? (confirmed ? "Take back" : "Decline") : confirmed ? "Change the day" : "Confirm";
    if (await askConfirm(question, label, status === "declined")) decide.mutate({ id: z.id, was: z.status, status, ...(status === "confirmed" && { date, time, ...(confirmed && { wasDate: held.date, wasTime: held.time }) }) }, { onSuccess: () => setDay(null) });
  };
  return (
    <>
      {canConfirm && z.status !== "declined" && (
        <div className="flex flex-wrap items-end gap-3">
          <Field id={`${id}-date`} label="Day (optional)" className="max-sm:flex-1">
            <Input type="date" value={date} {...span} min={today > span.min ? today : span.min} {...dayField} onChange={(e) => setDay({ date: e.currentTarget.value, time })} />
          </Field>
          <Field id={`${id}-time`} label="New York time (optional)" className="max-sm:flex-1">
            <Input type="time" value={time} onChange={(e) => setDay({ date, time: e.currentTarget.value })} />
          </Field>
        </div>
      )}
      {!(z.past && confirmed) && (
        <div className="flex flex-wrap gap-2.5">
          {canConfirm && (!confirmed || moved) && (
            <Button variant={z.status === "declined" ? "outline" : "primary"} size="compact" busy={decide.isPending && decide.variables?.id === z.id && decide.variables.status === "confirmed"} disabled={decide.isPending}
              aria-label={`${confirmed ? "Save the day of" : "Confirm"} ${z.name}’s ${month} Zoom`} onClick={() => void answer("confirmed")}>
              {confirmed ? "Save the day" : "Confirm"}
            </Button>
          )}
          {z.status !== "declined" && (
            <Button variant="outline" size="compact" busy={decide.isPending && decide.variables?.id === z.id && decide.variables.status === "declined"} disabled={decide.isPending}
              aria-label={`${confirmed ? "Take back" : "Decline"} ${z.name}’s ${month} Zoom`} onClick={() => void answer("declined")}>
              {confirmed ? "Take back" : "Decline"}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
