// The admin side of Cal, on the internal kit (twc-app.css). Every call is checked again by requireAdmin in cal.server.ts.
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn, SelectControl } from "@/index";
import { postApi } from "@/app/api";
import { FEED_RESIZE, resizeImage } from "@/app/resize-image";
import { dangerButton, fieldClass, linkClass, primaryButton, mainButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { Card, Chip, EmptySlot, InlineError, Toggle, type ChipTone } from "@/app/layout/app-ui";
import { Icon } from "@/app/layout/icons";
import { useNarrow } from "@/app/layout/narrow";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { matchCategory, nextWeekly, rsvpCsv, rsvpTotals, STATUS_LABEL, useAdminBusiness } from "./admin-state";
import { addCalRsvpFn, cancelCalEventFn, saveCalEventFn, saveCalEventTypeFn } from "./fns";
import {
  adminBusinessesQuery, adminCalBookingsQuery, adminCalEventsQuery, adminCalEventTypesQuery, adminCalRsvpsQuery, adminCalWaitlistQuery, invalidateCal,
} from "./queries";
import { locationKind, publicLocation } from "./event-state";
import { formatRange, isoToWall, timeZones, wallToIso } from "./time";
import {
  checkEvent, checkEventType, checkRsvp, EVENT_ACCESS, EVENT_ACCESS_LABEL, EVENT_VISIBILITIES, MAX_PLUS_ONES, RSVP_PLACE_NAME, RSVP_PLACES, RSVP_STATUSES, slugify,
  type AdminBooking, type AdminCalEvent, type BookingStatusFilter, type EditableEventType, type EventAccess, type EventAccessKind, type EventMode, type EventTab, type EventVisibility, type RsvpPlace, type RsvpStatus,
} from "./types";
import { ConfirmDialog, useToast } from "@/ui";
import { FormField } from "./ui";

const messageOf = (error: unknown) => (error as Error | null)?.message || "Something went wrong. Please try again.";


const region = "overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-app-accent";
// Long words (a link in a note, an address) break instead of pushing the row past the page, which would clip them.
const stackedRow = "flex flex-col items-start gap-2.5 border-b border-app-rule px-4 py-4 wrap-anywhere last:border-0 *:max-w-full";

/** A field focused from the keyboard stops above the editor's bar, which sticks to the window's foot on phones. */
const clearOfBar = "max-sm:[&_:is(input,textarea,button)]:scroll-mb-24";

/** An empty list: the dashed box beside a table, one line where rows are stacked, so two of them don't fill a phone. */
function Nothing({ narrow, children }: { narrow: boolean; children: React.ReactNode }) {
  return narrow ? <p className="px-4 py-4 text-[15px] text-app-muted">{children}</p> : <div className="p-4"><EmptySlot>{children}</EmptySlot></div>;
}

/**
 * After a save the checks refuse, focus goes to the first field they name, in the order the form shows them, so the
 * message is where she is (ADM-3): Save sits far below Title, Starts and Ends.
 */
function useFirstInvalid() {
  const form = React.useRef<HTMLFormElement>(null);
  const [refusals, setRefusals] = React.useState(0);
  React.useEffect(() => {
    if (refusals) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refusals]);
  return { form, refused: () => setRefusals((n) => n + 1) };
}

/** A date on two lines that never break inside: the day over its times, or the start over the end when it runs past midnight. */
function When({ start, end, timeZone }: { start: string; end: string; timeZone: string }) {
  const text = formatRange(start, end, timeZone, "en-US");
  const [first, ...rest] = text.split(" · ");
  const lines = rest.length === 1 ? [first, rest[0]] : text.split(/(?<= –) /);
  return <>{lines.map((line) => <span key={line} className="block whitespace-nowrap">{line}</span>)}</>;
}

export function BusinessSwitcher({ value, onChange }: { value?: string; onChange: (business?: string) => void }) {
  const names = useQuery({ ...adminBusinessesQuery, retry: false });
  if (!names.data || names.data.length < 2) return null;
  return (
    <FormField label="Business" className="max-w-70">
      {(p) => (
        <SelectControl {...p} className={fieldClass} value={value ?? names.data[0]} onValueChange={onChange}>
          {names.data.map((n) => <option key={n} value={n}>{n}</option>)}
        </SelectControl>
      )}
    </FormField>
  );
}

export function PublicLinkCopy({ slug, title }: { slug: string; title?: string }) {
  const { toast, toastNode } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/events/${encodeURIComponent(slug)}`);
      toast("Link copied", { done: true });
    } catch {
      toast("Couldn’t copy. The link is on the event’s public page.");
    }
  };
  return <><button type="button" className={cn(secondaryButton, "whitespace-nowrap")} aria-label={title ? `Copy link to ${title}` : undefined} onClick={() => void copy()}>Copy link</button>{toastNode}</>;
}

const VISIBILITY_LABEL: Record<EventVisibility, string> = { draft: "Draft", link: "Link only", members: "Members only", public: "Public" };
const VISIBILITY_HINT: Record<EventVisibility, string> = {
  draft: "Not published. Only admins can open it, even with the link.",
  link: "Off the calendar and out of search. Anyone with the link can open it.",
  members: "Approved members see it when signed in. Nobody else can open it, even with the link.",
  public: "On the calendar, for everyone.",
};

const eventChip = (e: AdminCalEvent): [ChipTone, string] =>
  e.status === "CANCELLED" ? ["no", "Cancelled"] : Date.parse(e.endTime) <= Date.now() ? ["muted", "Ended"]
    : !e.rsvp && e.capacity !== null && (e.spotsLeft ?? 1) <= 0 ? ["pending", "Full"] : ["ok", "Scheduled"];

/** A scheduled, upcoming event with people waiting and a seat free: someone should be moved up. */
const spotForWaitlist = (e: AdminCalEvent) =>
  !e.rsvp && (e.waiting ?? 0) > 0 && e.status === "SCHEDULED" && Date.parse(e.endTime) > Date.now() && e.capacity !== null && (e.spotsLeft ?? 0) > 0;

/**
 * A table from 78rem (a date takes two lines); below it each event is a stacked row of a list, its controls at the row's
 * start, where the floating Eve button never is.
 */
export function AdminEventsTable({ events, caption }: { events: AdminCalEvent[]; caption: string }) {
  const narrow = useNarrow();
  const cells = (e: AdminCalEvent) => {
    const [tone, label] = eventChip(e);
    const marks = [...(e.visibility !== "public" ? [VISIBILITY_LABEL[e.visibility]] : []), ...(e.rsvp ? [`RSVP on ${RSVP_PLACE_NAME[e.rsvp.place]}`] : [])];
    const going = <><span className="font-plex tabular-nums">{e.goingCount}{e.capacity !== null ? ` / ${e.capacity}` : ""}</span> going</>;
    const others = `${e.maybeCount} maybe · ${e.waiting ?? 0} waiting`;
    const spot = spotForWaitlist(e) && <Chip tone="pending">Spot open</Chip>;
    return {
      name: (
        <>
          <Link to="/admin/events/$uid" params={{ uid: e.uid }} className={cn("twc-hit font-display text-lg text-ink underline-offset-2 hover:underline", ring)}>{e.title}</Link>
          {!narrow && marks.map((mark) => <span key={mark} className="ml-2 align-middle"><Chip>{mark}</Chip></span>)}
          {e.category && <span className="block text-sm text-app-muted">{e.category}</span>}
        </>
      ),
      when: <When start={e.startTime} end={e.endTime} timeZone={e.timeZone} />,
      // Stacked, every chip sits on one line and the counts on the next; in the table each keeps its column.
      status: <><Chip tone={tone}>{label}</Chip>{narrow && marks.map((mark) => <Chip key={mark}>{mark}</Chip>)}{narrow && spot}</>,
      counts: narrow ? <>{going}<span className="text-app-muted"> · {others}</span></> : (
        <>
          <span className="block whitespace-nowrap">{going}</span>
          <span className="block text-sm whitespace-nowrap text-app-muted">{others}</span>
          {spot && <span className="mt-1.5 block">{spot}</span>}
        </>
      ),
      actions: (
        <>
          <Link to="/admin/events/$uid" params={{ uid: e.uid }} className={cn(secondaryButton, "whitespace-nowrap")} aria-label={`Open ${e.title}`}>Open</Link>
          <PublicLinkCopy slug={e.slug} title={e.title} />
        </>
      ),
    };
  };
  if (narrow) {
    return (
      <ul role="list" aria-label={caption}>
        {events.map((e) => {
          const c = cells(e);
          return (
            <li key={e.uid} className={stackedRow}>
              <div className="min-w-0">{c.name}</div>
              <p className="text-sm">{c.when}</p>
              <div className="flex flex-wrap gap-2">{c.status}</div>
              <p className="text-sm">{c.counts}</p>
              <div className="flex flex-wrap gap-2">{c.actions}</div>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div role="region" aria-label={caption} tabIndex={0} className={region}>
      <table className="w-full min-w-[44rem] text-left text-[15px]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-app-rule">
            {["Event", "When", "Status", "RSVPs"].map((h) => <th key={h} scope="col" className="twc-eyebrow px-3 py-3.5 whitespace-nowrap first:pl-4">{h}</th>)}
            <th scope="col" className="py-2.5 pr-4 pl-3"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => {
            const c = cells(e);
            return (
              <tr key={e.uid} className="border-b border-app-rule align-middle last:border-0">
                <th scope="row" className="py-3 pr-3 pl-4 font-normal">{c.name}</th>
                <td className="px-3 py-3 text-sm">{c.when}</td>
                <td className="px-3 py-3">{c.status}</td>
                <td className="px-3 py-3">{c.counts}</td>
                <td className="py-3 pr-4 pl-3"><div className="flex gap-2">{c.actions}</div></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** /admin/events. Cal being down shows here and nowhere else. */
export function GatheringsPanel() {
  const [business, setBusiness] = useAdminBusiness();
  const [tab, setTab] = React.useState<EventTab>("upcoming");
  const [skip, setSkip] = React.useState(0);
  const events = useQuery({ ...adminCalEventsQuery({ tab, skip, ...(business ? { business } : {}) }), retry: false });
  const pick = (next: EventTab) => { setTab(next); setSkip(0); };
  const total = events.data?.total ?? 0;
  return (
    <Card
      id="events" title="Events" subtitle="Everything on the calendar"
      action={<Link to="/admin/events/new" className={cn(primaryButton, "shrink-0")}>New event</Link>}
    >
      <div className="flex flex-wrap items-end justify-between gap-4 px-4 py-3">
        <div role="group" aria-label="Which events" className="flex gap-2">
          {(["upcoming", "past"] as const).map((t) => <button key={t} type="button" aria-pressed={tab === t} className="air-filter" onClick={() => pick(t)}>{t === "upcoming" ? "Upcoming" : "Past"}</button>)}
        </div>
        <BusinessSwitcher value={business} onChange={(b) => { setBusiness(b); setSkip(0); }} />
      </div>
      {events.isError ? <InlineError message={messageOf(events.error)} onRetry={() => void events.refetch()} />
        : events.isPending ? <p role="status" className="p-4 text-sm text-app-muted">Loading events…</p>
        : !events.data.events.length ? <div className="p-4"><EmptySlot icon="calendar-days">{tab === "upcoming" ? "Nothing on the calendar yet. Add the first event." : "No past events yet."}</EmptySlot></div>
        : <AdminEventsTable events={events.data.events} caption={tab === "upcoming" ? "Upcoming events" : "Past events"} />}
      {total > 25 && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
          <button type="button" className={secondaryButton} disabled={skip === 0} onClick={() => setSkip(Math.max(skip - 25, 0))}>Newer page</button>
          <span>{skip + 1}–{Math.min(skip + 25, total)} of {total}</span>
          <button type="button" className={secondaryButton} disabled={skip + 25 >= total} onClick={() => setSkip(skip + 25)}>Next page</button>
        </div>
      )}
    </Card>
  );
}

/**
 * How people come, as the editor starts it (E-9): what was saved, or for an event saved before, a reading of its old
 * location that only fills the fields in. The admin's save is what makes it a stored fact. A new event starts in person.
 */
function placeFields(source?: AdminCalEvent): { mode: EventMode; address: string; joinDetails: string } {
  if (source?.placeKept && source.mode) {
    return { mode: source.mode, address: source.mode === "online" ? "" : source.location ?? "", joinDetails: source.joinDetails ?? "" };
  }
  const old = source?.location?.trim() ?? "";
  if (!old || locationKind(old) === "place") return { mode: "in_person", address: old, joinDetails: "" };
  // A link-free "Online" says nothing about how to join; anything else is the call's details.
  // Cal's internal `integrations:*` value is no link anyone can use, as the server reads it too.
  return { mode: "online", address: "", joinDetails: publicLocation(old) === old || /^integrations:/i.test(old) ? "" : old };
}

/** The editor's fields for an event, a copy of one (`template`: a week on, without its web address), or a blank one. */
function editorFields(event?: AdminCalEvent, template?: AdminCalEvent) {
  const source = event ?? template;
  const zone = source?.timeZone ?? "America/New_York";
  const start = source ? isoToWall(source.startTime, zone) : "";
  const end = source ? isoToWall(source.endTime, zone) : "";
  const times = template && !event ? nextWeekly(start, end, isoToWall(new Date().toISOString(), zone)) : { start, end };
  return {
    title: source?.title ?? "", slug: event?.slug ?? "", description: source?.description ?? "", category: source?.category ?? "",
    coverImageUrl: source?.coverImageUrl ?? "", ...placeFields(source), timeZone: zone, ...times,
    capacity: source?.capacity === null || source?.capacity === undefined ? "" : String(source.capacity),
    // A new event (or copy) is a draft until it is published.
    visibility: event?.visibility ?? ("draft" as EventVisibility), showAttendees: source?.showAttendees ?? true,
    // A copy is a new event: its RSVP page elsewhere isn't this one's.
    rsvpPlace: (event?.rsvp?.place ?? "site") as RsvpPlace | "site", rsvpUrl: event?.rsvp?.url ?? "", lumaId: event?.rsvp?.lumaId ?? "",
    ...accessFields(source?.access),
  };
}
/** Who it's for, as the editor holds it: "" says nothing. */
const accessFields = (access: EventAccess | null | undefined) => ({
  access: (access?.kind ?? "") as EventAccessKind | "", memberPrice: access?.memberPrice ?? "", guestPrice: access?.guestPrice ?? "", atDoor: !!access?.atDoor, online: !!access?.online,
});
const accessUnchanged = (d: ReturnType<typeof accessFields>, stored: EventAccess | null | undefined) => {
  const was = accessFields(stored);
  return d.access === was.access && (d.access !== "ticketed" || (d.memberPrice.trim() === was.memberPrice && d.guestPrice.trim() === was.guestPrice && d.atDoor === was.atDoor && d.online === was.online));
};
const ACCESS_HINT: Record<EventAccessKind | "", string> = {
  "": "Not said: visitors RSVP as guests.",
  members: "Visitors see “Join to attend”, and can’t RSVP as guests.",
  guests: "Visitors RSVP as guests on the event’s page.",
  ticketed: "Visitors see the prices and “Tickets open soon”, and nobody RSVPs, unless it is paid at the door or sold online.",
};
/** Whether two copies of an event agree on everything the editor holds as typed. Who can see it and where people RSVP aren't here: the form follows those by itself. */
const DETAILS = ["title", "slug", "description", "category", "coverImageUrl", "startTime", "endTime", "timeZone", "location", "mode", "joinDetails", "capacity", "showAttendees"] as const;
// Who it's for is compared by value: an object read again is never the same one.
const sameDetails = (a: AdminCalEvent, b: AdminCalEvent) =>
  DETAILS.every((key) => a[key] === b[key]) && JSON.stringify(accessFields(a.access)) === JSON.stringify(accessFields(b.access));

/**
 * Create, edit or duplicate an event. A new event starts as a Draft, which only admins can open, until an admin
 * publishes it; a duplicate (`template`) takes everything but the web address, a week on from the original.
 * A change is sent with the version of the copy its fields came from (`base`), so one made from an older copy is
 * refused; when the event's details move on under the form, it says so and offers the latest instead of saving over them.
 */
export function EventEditorForm({ event, template, business }: { event?: AdminCalEvent; template?: AdminCalEvent; business?: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast, toastNode } = useToast();
  const editing = !!event;
  const [d, setD] = React.useState(() => editorFields(event, template));
  const [base, setBase] = React.useState(event);
  // The categories in use, offered as the field's suggestions; one typed in another case takes the used spelling.
  const known = useQuery({ ...adminCalEventsQuery({ tab: "upcoming", skip: 0, ...(business ? { business } : {}) }), retry: false }).data?.categories ?? [];
  const listId = React.useId();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const invalid = useFirstInvalid();
  const zones = React.useMemo(() => timeZones(d.timeZone), [d.timeZone]);
  // Edited since it opened, was saved or took the latest copy: what the admin typed, not what the form follows by itself.
  // Counted, so a save clears it only when nothing was typed while it was on its way (that typing is still unsaved).
  const [edited, setEdited] = React.useState(false);
  const edits = React.useRef(0);
  const sentAt = React.useRef(0);
  const sentD = React.useRef(d);
  // A new event once its first save created it: a later save here (after Stay, when it was saved with typing still
  // unsaved) changes that event instead of creating another.
  const created = React.useRef<AdminCalEvent | null>(null);
  const set = <K extends keyof typeof d>(key: K, value: (typeof d)[K]) => { edits.current += 1; setEdited(true); setD((v) => ({ ...v, [key]: value })); };
  // Publish, above this form, changes who can see it: follow it, or the next save here would change it back.
  const current = event?.visibility;
  React.useEffect(() => { if (current) setD((v) => ({ ...v, visibility: current })); }, [current]);
  // So does Eve or another tab with where people RSVP. By value: a refetch that changes nothing keeps what is being typed.
  const { place, url: rsvpUrl = "", lumaId } = event?.rsvp ?? {};
  const kept = { rsvpPlace: place ?? "site" as const, rsvpUrl, lumaId: lumaId ?? "" };
  React.useEffect(() => {
    if (editing) setD((v) => ({ ...v, rsvpPlace: place ?? "site", rsvpUrl, lumaId: lumaId ?? "" }));
  }, [editing, place, rsvpUrl, lumaId]);
  const save = useMutation({
    mutationFn: (body: unknown) => {
      const into = event ?? created.current;
      return saveCalEventFn({ data: { ...(into ? { uid: into.uid, version: (event ? base ?? event : into).version } : {}), event: body, ...(business ? { business } : {}) } });
    },
    onSuccess: async (saved) => {
      // First, so the list that comes back next is the copy these fields are now from.
      if (event) setBase(saved);
      else created.current = saved;
      const caughtUp = edits.current === sentAt.current;
      if (caughtUp) setEdited(false);
      await invalidateCal(queryClient);
      // What was kept: a pasted link loses its query, and a web address is tidied (or stays, when left blank). Each one
      // only where it is still what was sent: what was typed there while the save was on its way is still unsaved.
      const kept = (now: string, was: string, stored: string) => (now === was ? stored : now);
      setD((v) => ({
        ...v,
        slug: kept(v.slug, sentD.current.slug, saved.slug),
        rsvpUrl: kept(v.rsvpUrl, sentD.current.rsvpUrl, saved.rsvp?.url ?? ""),
        lumaId: kept(v.lumaId, sentD.current.lumaId, saved.rsvp?.lumaId ?? ""),
      }));
      toast(saved.notified ? `Saved. Emailed the new details to ${saved.notified} ${saved.notified === 1 ? "person" : "people"}.` : "Saved", { done: true });
      // Saved: the new event's page is where its details are now, so nothing is left to ask about.
      if (!event) void navigate({ to: "/admin/events/$uid", params: { uid: saved.uid }, ignoreBlocker: caughtUp });
    },
    onError: () => invalidateCal(queryClient), // it may already be closed here, or have changed: show it as it is now
  });
  // The event as it is now, once that is no longer the copy the fields came from: a later version, or the same one
  // with other details (a change made in Cal itself, or a copy read while another save was on its way). A change the
  // form follows by itself (Publish above it, where people RSVP) or one that changed nothing only moves the version
  // on; a change to what is typed here is the admin's to look at, and nothing is saved over it.
  const latest = event && base && !save.isPending && (event.version > base.version || (event.version === base.version && !sameDetails(event, base))) ? event : null;
  const moved = !!latest && !sameDetails(latest, base!);
  React.useEffect(() => { if (latest && !moved) setBase(latest); }, [latest, moved]);
  const loadLatest = () => {
    if (!latest) return;
    setD(editorFields(latest));
    setBase(latest);
    setEdited(false);
    setErrors({});
    save.reset();
  };
  useUnsavedGuard(edited, "this event");
  const submit = () => {
    // Enter in a field submits too, whatever the button says.
    if (moved || save.isPending) return undefined;
    // A copy keeps its title, so its web address gets the new date unless the admin typed one.
    const slug = d.slug || (template && !event ? `${d.title} ${d.start.slice(0, 10)}` : "");
    const raw = {
      title: d.title, slug, description: d.description, category: matchCategory(d.category, known), coverImageUrl: d.coverImageUrl,
      mode: d.mode, location: d.mode === "online" ? "" : d.address, joinDetails: d.mode === "in_person" ? "" : d.joinDetails,
      timeZone: d.timeZone, capacity: d.capacity, visibility: d.visibility, showAttendees: d.showAttendees,
      ...(editing && accessUnchanged(d, event?.access) ? {}
        : { access: d.access ? { kind: d.access, memberPrice: d.memberPrice, guestPrice: d.guestPrice, ...(d.access === "ticketed" && d.atDoor ? { atDoor: true as const } : {}), ...(d.access === "ticketed" && d.online ? { online: true as const } : {}) } : null }),
      // Left out when untouched, so an old tab can't undo a choice made since.
      ...(editing && d.rsvpPlace === kept.rsvpPlace && d.rsvpUrl === kept.rsvpUrl && d.lumaId === kept.lumaId ? {}
        : { rsvp: d.rsvpPlace === "site" ? null : { place: d.rsvpPlace, url: d.rsvpUrl, lumaId: d.lumaId } }),
      startTime: wallToIso(d.start, d.timeZone) ?? "", endTime: wallToIso(d.end, d.timeZone) ?? "",
    };
    const checked = checkEvent(raw, !event);
    // The address is `location` to the check.
    if (!checked.ok) invalid.refused();
    if (!checked.ok) return setErrors({ ...checked.errors, ...(checked.errors.location ? { address: checked.errors.location } : {}) });
    setErrors({});
    sentAt.current = edits.current;
    sentD.current = d;
    return save.mutate(checked.value);
  };
  const text = (key: "title" | "slug" | "coverImageUrl" | "address" | "joinDetails" | "rsvpUrl" | "lumaId" | "memberPrice" | "guestPrice", label: string, hint?: string, required?: boolean) => (
    <FormField label={label} hint={hint} error={errors[key]} required={required}>
      {(p) => <input {...p} className={fieldClass} value={d[key]} onChange={(e) => set(key, e.target.value)} />}
    </FormField>
  );
  return (
    <form ref={invalid.form} noValidate aria-label={event ? `Edit ${event.title}` : template ? `Copy of ${template.title}` : "New event"} className={cn("flex flex-col gap-5 py-4 max-sm:pb-0", clearOfBar)} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {template && !event && <p className="text-sm">A copy of <strong>{template.title}</strong>, a week on. Check the date, then create it; its RSVPs and waitlist stay with the original.</p>}
      {text("title", "Title", undefined, true)}
      {text("slug", "Web address", d.slug ? `/events/${slugify(d.slug)}` : template && !event ? "Made from the title and date when left blank." : "Made from the title when left blank.")}
      <FormField label="Description" hint="Plain text. Line breaks are kept." error={errors.description}>
        {(p) => <textarea {...p} className={fieldClass} maxLength={10_000} value={d.description} onChange={(e) => set("description", e.target.value)} />}
      </FormField>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <FormField label="Starts" required error={errors.startTime}>
          {(p) => <input {...p} type="datetime-local" className={fieldClass} value={d.start} onChange={(e) => set("start", e.target.value)} />}
        </FormField>
        <FormField label="Ends" required error={errors.endTime}>
          {(p) => <input {...p} type="datetime-local" className={fieldClass} value={d.end} onChange={(e) => set("end", e.target.value)} />}
        </FormField>
      </div>
      <FormField label="Time zone" hint="The times above are read in this zone." error={errors.timeZone}>
        {(p) => <SelectControl {...p} className={fieldClass} value={d.timeZone} onValueChange={(zone) => set("timeZone", zone)}>{zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}</SelectControl>}
      </FormField>
      <FormField label="How people come" error={errors.mode}>
        {(p) => (
          <SelectControl {...p} className={fieldClass} value={d.mode} onValueChange={(mode) => set("mode", mode as EventMode)}>
            <option value="in_person">In person</option>
            <option value="online">Online</option>
            <option value="hybrid">In person and online</option>
          </SelectControl>
        )}
      </FormField>
      {base && !base.placeKept && base.location && (
        <p className="text-sm">Filled in from its old location, “{base.location}”. Check these before you save: what you save here is what visitors are shown.</p>
      )}
      {d.mode !== "online" && text("address", "Address", "Shown to everyone, with a map link.", d.mode === "hybrid")}
      {d.mode !== "in_person" && text("joinDetails", "Joining details", "The call’s link or dial-in. Only members, admins and guests who RSVP Going or Maybe get it.")}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <FormField label="Category" hint={known.length ? "Pick one in use, or type a new one." : undefined} error={errors.category}>
          {(p) => (
            <>
              <input {...p} list={listId} autoComplete="off" className={fieldClass} value={d.category} onChange={(e) => set("category", e.target.value)} />
              <datalist id={listId}>{known.map((c) => <option key={c} value={c} />)}</datalist>
            </>
          )}
        </FormField>
        <FormField label="Capacity" hint="Blank means unlimited." error={errors.capacity}>
          {(p) => <input {...p} type="number" min={1} className={fieldClass} value={d.capacity} onChange={(e) => set("capacity", e.target.value)} />}
        </FormField>
      </div>
      {text("coverImageUrl", "Cover image address", "An https:// image link, or upload one below.")}
      <CoverUpload onUploaded={(url) => set("coverImageUrl", url)} />
      <FormField label="Who can see it" hint={VISIBILITY_HINT[d.visibility]} error={errors.visibility}>
        {(p) => (
          <SelectControl {...p} className={fieldClass} value={d.visibility} onValueChange={(v) => set("visibility", v as EventVisibility)}>
            {EVENT_VISIBILITIES.map((v) => <option key={v} value={v}>{VISIBILITY_LABEL[v]}</option>)}
          </SelectControl>
        )}
      </FormField>
      <FormField label="Who it’s for" hint={ACCESS_HINT[d.access]} error={errors.access}>
        {(p) => (
          <SelectControl {...p} className={fieldClass} value={d.access} onValueChange={(v) => set("access", v as EventAccessKind | "")}>
            <option value="">Not said</option>
            {EVENT_ACCESS.map((k) => <option key={k} value={k}>{EVENT_ACCESS_LABEL[k]}</option>)}
          </SelectControl>
        )}
      </FormField>
      {d.access === "ticketed" && (
        <>
          {text("memberPrice", "Member price", "Such as 30 or $12.50, or as it should read. Leave it blank and no member price is shown.")}
          {text("guestPrice", "Guest price", "Such as 45 or $12.50, or as it should read. Leave it blank and no guest price is shown; sold online, no guest ticket is offered.")}
          <Toggle label="Paid at the door" description="Members and guests RSVP here as usual, and the page says “Pay at the door” instead of “Tickets open soon”. Nothing is charged here." checked={d.atDoor} onCheckedChange={(on) => { set("atDoor", on); if (on) set("online", false); }} />
          <Toggle label="Sell tickets online" description="Members and guests buy a ticket here with a card, and buying it is their RSVP. Each price must be an amount. Until card payments are switched on, the page still says “Tickets open soon”." checked={d.online} onCheckedChange={(on) => { set("online", on); if (on) set("atDoor", false); }} />
        </>
      )}
      <FormField label="Where people RSVP" hint={d.rsvpPlace === "site" ? "On the event’s page here." : `The event’s page links there. If the time or place changes, change it on ${RSVP_PLACE_NAME[d.rsvpPlace]} too.`}>
        {(p) => (
          <SelectControl {...p} className={fieldClass} value={d.rsvpPlace} onValueChange={(v) => set("rsvpPlace", v as RsvpPlace | "site")}>
            <option value="site">On this site</option>
            {RSVP_PLACES.map((place) => <option key={place} value={place}>{RSVP_PLACE_NAME[place]}</option>)}
          </SelectControl>
        )}
      </FormField>
      {d.rsvpPlace !== "site" && (
        <>
          {text("rsvpUrl", `${RSVP_PLACE_NAME[d.rsvpPlace]} RSVP link`, "The event’s https:// link.", true)}
          {d.rsvpPlace === "luma" && text("lumaId", "Luma embed code", "Optional. Paste Luma’s embed code or event ID (evt-…) and people can answer without leaving the page.")}
          {d.visibility === "members" && <p className="text-sm">Anyone with the {RSVP_PLACE_NAME[d.rsvpPlace]} link can open it there: it doesn’t know who is a member.</p>}
          {event && !event.rsvp && event.goingCount + event.maybeCount + (event.waiting ?? 0) > 0 && (
            <p role="status" className="border border-ink bg-app-pending px-3 py-2 text-sm text-ink">
              {event.goingCount} going, {event.maybeCount} maybe and {event.waiting ?? 0} on the waitlist already answered here. Nothing is moved or deleted, and they aren’t told: ask them to RSVP on {RSVP_PLACE_NAME[d.rsvpPlace]}.
            </p>
          )}
        </>
      )}
      <Toggle label="Show who’s coming" description="First names on the public page." checked={d.showAttendees} onCheckedChange={(on) => set("showAttendees", on)} />
      {/* On phones Save stays at the window's foot for as long as the form is in view, beside the Eve button, with what
          stops it right above. `bg-`: a Card's rows take the side padding off a form's direct children without one. */}
      <div className="flex flex-col items-start gap-5 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-4 max-sm:gap-3 max-sm:border-t max-sm:border-ink max-sm:bg-sb-ground max-sm:px-4 max-sm:py-4">
        {moved && (
          <div role="alert" className="flex w-full flex-wrap items-center justify-between gap-3 border border-ink bg-app-pending px-4 py-3 text-ink">
            <p className="text-sm"><strong>This event changed since you opened it.</strong> What you typed is still here, and saving it would undo that change. Copy anything you want to keep, then load the latest.</p>
            <button type="button" className={secondaryButton} onClick={loadLatest}>Load the latest</button>
          </div>
        )}
        {save.isError && !moved && <p role="alert" className="twc-error">{messageOf(save.error)}</p>}
        <button type="submit" className={mainButton} disabled={save.isPending || moved}>{save.isPending ? "Saving…" : event ? "Save changes" : d.visibility === "draft" ? "Save draft" : "Create and publish"}</button>
      </div>
      {toastNode}
    </form>
  );
}

const COVER_TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * Uploads a cover to the site (shrunk in the browser first, checked and stripped on the server) and puts its address
 * in the field above; Save keeps it. No preview: the page shows the cover once the event is saved.
 */
function CoverUpload({ onUploaded }: { onUploaded: (url: string) => void }) {
  const id = React.useId();
  const [state, setState] = React.useState<{ busy?: boolean; name?: string; error?: string }>({});
  const pick = async (picked: File | undefined) => {
    if (!picked) return;
    if (!COVER_TYPES.includes(picked.type)) return setState({ error: "Please choose a JPG, PNG or WebP image." });
    setState({ busy: true, name: picked.name });
    try {
      const file = await resizeImage(picked, FEED_RESIZE);
      if (file.size > 5 * 1024 * 1024) throw new Error("That image is over 5 MB. Please choose a smaller one.");
      const form = new FormData();
      form.set("kind", "event-cover");
      form.set("file", file);
      const { url } = await postApi<{ url: string }>("/api/images", form);
      onUploaded(url);
      setState({ name: picked.name });
    } catch (error) {
      setState({ error: messageOf(error) });
    }
    return undefined;
  };
  // The native input stays (hidden to the eye, not to a keyboard or a screen reader) inside the outline pill that opens it.
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className={cn(secondaryButton, "cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-app-accent has-[:disabled]:cursor-default has-[:disabled]:opacity-50")}>
          <Icon name="image" className="size-3.75" />Upload a cover
          <input id={id} type="file" accept={COVER_TYPES.join(",")} aria-describedby={`${id}-hint`} disabled={state.busy} className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {state.name && <span className="min-w-0 text-sm font-medium break-all">{state.name}</span>}
      </div>
      <p id={`${id}-hint`} role="status" className="twc-hint">
        {state.busy ? "Uploading…" : state.name ? "Uploaded. Save to use it." : "JPG, PNG or WebP. It’s stored on this site."}
      </p>
      {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
    </div>
  );
}

/** A scheduled draft says so above the editor and publishes it in one press. */
export function PublishBar({ event, business }: { event: AdminCalEvent; business?: string }) {
  const queryClient = useQueryClient();
  const publish = useMutation({
    // Only who can see it: the server lays it over the event as it is now, so nothing else can be undone from this copy.
    mutationFn: (visibility: EventVisibility) => saveCalEventFn({ data: { uid: event.uid, version: event.version, event: { visibility }, ...(business ? { business } : {}) } }),
    onSettled: () => invalidateCal(queryClient),
  });
  if (event.visibility !== "draft" || event.status === "CANCELLED") return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 border border-ink bg-app-pending px-4 py-3 text-ink">
      <p className="text-sm"><strong>Not published.</strong> It isn’t on the calendar or in search, and only admins can open it.</p>
      <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
        <button type="button" className={secondaryButton} disabled={publish.isPending} onClick={() => publish.mutate("members")}>Publish to members only</button>
        <button type="button" className={mainButton} disabled={publish.isPending} onClick={() => publish.mutate("public")}>{publish.isPending ? "Publishing…" : "Publish"}</button>
      </div>
      {publish.isError && <p role="alert" className="w-full text-sm text-danger">{messageOf(publish.error)}</p>}
    </div>
  );
}

export function CancelEventDialog({ event, business }: { event: AdminCalEvent; business?: string }) {
  const queryClient = useQueryClient();
  const { toast, toastNode } = useToast();
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const cancel = useMutation({
    mutationFn: () => cancelCalEventFn({ data: { uid: event.uid, ...(note.trim() ? { note } : {}), ...(business ? { business } : {}) } }),
    onSuccess: async ({ notified }) => {
      await invalidateCal(queryClient);
      setOpen(false);
      toast(notified ? `Cancelled. Emailed ${notified} ${notified === 1 ? "person" : "people"}.` : "Cancelled.", { done: true });
    },
  });
  // Cancelled, the button goes; the dialog closes and the note stays.
  const gone = event.status === "CANCELLED";
  const ended = Date.parse(event.endTime) <= Date.now();
  // Nobody going, maybe or waiting, and no ticket paid online: nobody to email, so no note and no promise of one (ADM-8).
  const nobody = event.goingCount + event.maybeCount + (event.waiting ?? 0) === 0 && !event.access?.online;
  const emails = !ended && !nobody;
  return (
    <>
      {!gone && <button type="button" className={cn(dangerButton, "air-btn--sm max-sm:bg-transparent max-sm:text-danger")} onClick={() => setOpen(true)}>Cancel event</button>}
      <ConfirmDialog
        form open={open} title={`Cancel ${event.title}?`} confirmLabel={emails ? "Cancel and email" : "Cancel event"} cancelLabel="Keep it" danger busy={cancel.isPending}
        onClose={() => setOpen(false)} onConfirm={() => cancel.mutate()} error={cancel.isError && messageOf(cancel.error)}
      >
        <p>It stays on the calendar marked cancelled, and no one can RSVP. {event.goingCount} {event.goingCount === 1 ? "person is" : "people are"} going.</p>
        {event.rsvp && <p>Guests on {RSVP_PLACE_NAME[event.rsvp.place]} must be told there.</p>}
        {event.access?.online && <p>Every ticket paid online is refunded in full, and its email says so.</p>}
        {emails && (
          <FormField label="A note for them (optional)" hint="Everyone going, maybe or on the waitlist gets an email saying it’s cancelled, with this note.">
            {(p) => <textarea {...p} className={fieldClass} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />}
          </FormField>
        )}
      </ConfirmDialog>
      {toastNode}
    </>
  );
}

const STATUS_TONE: Record<RsvpStatus, ChipTone> = { GOING: "ok", MAYBE: "pending", NOT_GOING: "muted" };

export function AddRsvpDialog({ event, business }: { event: AdminCalEvent; business?: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ name: "", email: "", status: "GOING" as RsvpStatus, plusOnes: "0", note: "" });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const add = useMutation({
    mutationFn: (rsvp: unknown) => addCalRsvpFn({ data: { uid: event.uid, rsvp, ...(business ? { business } : {}) } }),
    onSuccess: async () => {
      await invalidateCal(queryClient);
      setOpen(false);
      setV({ name: "", email: "", status: "GOING", plusOnes: "0", note: "" });
    },
  });
  const submit = () => {
    const checked = checkRsvp({ ...v, plusOnes: Number(v.plusOnes) });
    if (!checked.ok) return setErrors(checked.errors);
    setErrors({});
    return add.mutate(checked.value);
  };
  return (
    <>
      <button type="button" className={primaryButton} onClick={() => setOpen(true)}>Add an RSVP</button>
      <ConfirmDialog form open={open} title="Add an RSVP" confirmLabel="Add RSVP" cancelLabel="Close" busy={add.isPending} error={add.isError && messageOf(add.error)} onClose={() => setOpen(false)} onConfirm={submit}>
        <p className="text-sm">An email that already answered is updated.</p>
        <FormField label="Name" required error={errors.name}>{(p) => <input {...p} className={fieldClass} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</FormField>
        <FormField label="Email" required error={errors.email}>{(p) => <input {...p} type="email" className={fieldClass} value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}</FormField>
        <FormField label="Answer">
          {(p) => <SelectControl {...p} className={fieldClass} value={v.status} onValueChange={(status) => setV({ ...v, status: status as RsvpStatus })}>{RSVP_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</SelectControl>}
        </FormField>
        <FormField label="Guests" error={errors.plusOnes}>{(p) => <input {...p} type="number" min={0} max={MAX_PLUS_ONES} className={fieldClass} value={v.plusOnes} onChange={(e) => setV({ ...v, plusOnes: e.target.value })} />}</FormField>
        <FormField label="Note" error={errors.note}>{(p) => <textarea {...p} className={fieldClass} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}</FormField>
      </ConfirmDialog>
    </>
  );
}

export function RsvpTable({ event, business }: { event: AdminCalEvent; business?: string }) {
  const rsvps = useQuery({ ...adminCalRsvpsQuery(event.uid, business), retry: false });
  const [filter, setFilter] = React.useState<RsvpStatus | "ALL">("ALL");
  const narrow = useNarrow();
  const rows = rsvps.data ?? [];
  const shown = filter === "ALL" ? rows : rows.filter((r) => r.status === filter);
  const totals = rsvpTotals(rows);
  const download = () => {
    const url = URL.createObjectURL(new Blob([rsvpCsv(shown)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${event.slug}-rsvps.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Card
      title="RSVPs" subtitle={`${totals.going} going${totals.guests ? ` + ${totals.guests} ${totals.guests === 1 ? "guest" : "guests"} = ${totals.seats} seats` : ""} · ${totals.maybe}\u00a0maybe · ${totals.notGoing}\u00a0can’t\u00a0go`}
      action={event.rsvp ? undefined : <AddRsvpDialog event={event} business={business} />}
    >
      {event.rsvp && <p className="px-4 pt-3 text-sm">People RSVP on {RSVP_PLACE_NAME[event.rsvp.place]}. This list is who answered here before.</p>}
      {/* Stacked, nothing to filter or download is no row of controls. */}
      {(!narrow || rows.length > 0) && <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-3">
        <FormField label="Show" className="max-w-50">
          {(p) => (
            <SelectControl {...p} className={fieldClass} value={filter} onValueChange={(next) => setFilter(next as RsvpStatus | "ALL")}>
              <option value="ALL">Everyone ({rows.length})</option>
              {RSVP_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </SelectControl>
          )}
        </FormField>
        <button type="button" className={secondaryButton} disabled={!shown.length} onClick={download}>Download CSV</button>
      </div>}
      {rsvps.isError ? <InlineError message={messageOf(rsvps.error)} onRetry={() => void rsvps.refetch()} />
        : rsvps.isPending ? <p role="status" className="p-4 text-sm text-app-muted">Loading RSVPs…</p>
        : !shown.length ? <Nothing narrow={narrow}>No RSVPs here yet.</Nothing>
        : narrow ? (
          <ul role="list" aria-label="RSVP list">
            {shown.map((r) => (
              <li key={r.uid} className={cn(stackedRow, "gap-1.5 py-3")}>
                <div className="flex w-full items-start justify-between gap-3"><span className="min-w-0 font-medium">{r.name}</span><Chip tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Chip></div>
                <a className={cn(linkClass, "twc-hit break-words")} href={`mailto:${encodeURIComponent(r.email)}`}>{r.email}</a>
                {r.plusOnes > 0 && <p className="text-sm">+ {r.plusOnes} {r.plusOnes === 1 ? "guest" : "guests"}</p>}
                {r.note && <p className="text-sm break-words whitespace-pre-line">{r.note}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <div role="region" aria-label="RSVP list" tabIndex={0} className={region}>
            <table className="w-full min-w-[36rem] text-left text-[15px]">
              <caption className="sr-only">RSVPs for {event.title}</caption>
              <thead><tr className="border-b border-app-rule">{["Name", "Email", "Answer", "Guests", "Note"].map((h) => <th key={h} scope="col" className="twc-eyebrow px-4 py-3.5 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.uid} className="border-b border-app-rule last:border-0">
                    <th scope="row" className="px-4 py-2.5 font-medium">{r.name}</th>
                    <td className="px-4 py-2.5"><a className={linkClass} href={`mailto:${encodeURIComponent(r.email)}`}>{r.email}</a></td>
                    <td className="px-4 py-2.5"><Chip tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Chip></td>
                    <td className="px-4 py-2.5 tabular-nums">{r.plusOnes}</td>
                    <td className="max-w-70 px-4 py-2.5 text-sm break-words whitespace-pre-line">{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </Card>
  );
}

/**
 * Who waits for a place at a full event (event_waitlist, 0021; Cal has no waitlist), first come first. "Add as going"
 * is the admin's RSVP for that person; once Cal takes it, the server drops her from the list.
 */
export function WaitlistCard({ event, business }: { event: AdminCalEvent; business?: string }) {
  const queryClient = useQueryClient();
  const list = useQuery({ ...adminCalWaitlistQuery(event.uid), retry: false });
  const narrow = useNarrow();
  const add = useMutation({
    mutationFn: (person: { name: string; email: string }) =>
      addCalRsvpFn({ data: { uid: event.uid, rsvp: { ...person, status: "GOING" }, ...(business ? { business } : {}) } }),
    onSuccess: () => invalidateCal(queryClient),
  });
  const rows = list.data ?? [];
  return (
    <Card title="Waitlist" subtitle={rows.length ? `${rows.length} waiting, first come first` : "Nobody is waiting"}>
      {rows.length > 0 && spotForWaitlist({ ...event, waiting: rows.length }) && (
        <p role="status" className="mx-4 mt-3 max-sm:mx-0 border border-ink bg-app-pending px-3 py-2 text-sm text-ink">
          {event.spotsLeft === 1 ? "A spot is open." : `${event.spotsLeft} spots are open.`} Add the first in line as going, then let her know.
        </p>
      )}
      {add.isError && <p role="alert" className="px-4 pt-3 text-sm text-danger">{messageOf(add.error)}</p>}
      {list.isError ? <InlineError message={messageOf(list.error)} onRetry={() => void list.refetch()} />
        : list.isPending ? <p role="status" className="p-4 text-sm text-app-muted">Loading the waitlist…</p>
        : !rows.length ? <Nothing narrow={narrow}>When the event is full, people can join the waitlist from its page.</Nothing>
        : (
          <ol role="list" className="flex flex-col">
            {rows.map((r, i) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-app-rule px-4 py-2.5 wrap-anywhere last:border-0 max-lg:flex-col max-lg:items-start">
                {/* On phones: her place, her name and the chip on one line, then her email and the date under the name. */}
                <span className="flex max-w-full min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 max-sm:grid max-sm:w-full max-sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                  <span className="tabular-nums text-app-muted">{i + 1}.</span>
                  <span className="font-medium">{r.name}</span>
                  <a className={cn(linkClass, "twc-hit max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-2 max-sm:justify-self-start")} href={`mailto:${encodeURIComponent(r.email)}`}>{r.email}</a>
                  {r.member && <Chip tone="ok">Member</Chip>}
                  <span className="text-sm text-app-muted max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-3">{new Date(r.createdAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</span>
                </span>
                {!event.rsvp && (
                  <button type="button" className={secondaryButton} disabled={add.isPending} onClick={() => add.mutate({ name: r.name, email: r.email })}>
                    Add as going<span className="sr-only">: {r.name}</span>
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}
    </Card>
  );
}

const BOOKING_TABS: { id: BookingStatusFilter; label: string }[] = [
  { id: "upcoming", label: "Upcoming" }, { id: "unconfirmed", label: "Unconfirmed" }, { id: "past", label: "Past" }, { id: "cancelled", label: "Cancelled" },
];

export function AdminBookingsTable({ business }: { business?: string }) {
  const [status, setStatus] = React.useState<BookingStatusFilter>("upcoming");
  const [skip, setSkip] = React.useState(0);
  const bookings = useQuery({ ...adminCalBookingsQuery({ status, skip, ...(business ? { business } : {}) }), retry: false });
  const narrow = useNarrow();
  const cells = (b: AdminBooking) => ({
    name: <><span className="font-display text-lg">{b.title}</span>{b.location && <span className="block text-sm break-words text-app-muted">{b.location}</span>}</>,
    when: <When start={b.start} end={b.end} timeZone={b.attendees[0]?.timeZone || "America/New_York"} />,
    who: (
      <>
        {b.attendees.map((a) => <span key={a.email} className="block">{a.name} · <a className={cn(linkClass, "max-w-full break-words")} href={`mailto:${encodeURIComponent(a.email)}`}>{a.email}</a>{a.notes ? <span className="block text-app-muted">{a.notes}</span> : null}</span>)}
        {b.guests.length > 0 && <span className="block text-app-muted">Guests: {b.guests.join(", ")}</span>}
      </>
    ),
    status: <><Chip tone={b.status === "accepted" ? "ok" : b.status === "cancelled" || b.status === "rejected" ? "no" : "pending"}>{b.status}</Chip>{b.cancellationReason && <span className="mt-1 block text-sm text-app-muted">{b.cancellationReason}</span>}</>,
  });
  return (
    <Card title="Bookings" subtitle="Who has booked an appointment">
      <div role="group" aria-label="Which bookings" className="flex flex-wrap gap-2 px-4 py-3 max-sm:grid max-sm:grid-cols-2">
        {BOOKING_TABS.map((t) => <button key={t.id} type="button" aria-pressed={status === t.id} className="air-filter justify-center" onClick={() => { setStatus(t.id); setSkip(0); }}>{t.label}</button>)}
      </div>
      {bookings.isError ? <InlineError message={messageOf(bookings.error)} onRetry={() => void bookings.refetch()} />
        : bookings.isPending ? <p role="status" className="p-4 text-sm text-app-muted">Loading bookings…</p>
        : !bookings.data.bookings.length ? <div className="p-4"><EmptySlot icon="calendar">Nothing here.</EmptySlot></div>
        : narrow ? <ul role="list" aria-label="Bookings">{bookings.data.bookings.map((b) => { const c = cells(b); return <li key={b.uid} className={stackedRow}><div className="min-w-0">{c.name}</div><p className="text-sm">{c.when}</p><div className="flex min-w-0 flex-col gap-1.5 text-sm">{c.who}</div><div>{c.status}</div></li>; })}</ul>
        : (
          <div role="region" aria-label="Bookings" tabIndex={0} className={region}>
            <table className="w-full min-w-[38rem] text-left text-[15px]">
              <caption className="sr-only">Bookings</caption>
              <thead><tr className="border-b border-app-rule">{["Appointment", "When", "Who", "Status"].map((h) => <th key={h} scope="col" className="twc-eyebrow px-4 py-3.5 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {bookings.data.bookings.map((b) => {
                  const c = cells(b);
                  return (
                    <tr key={b.uid} className="border-b border-app-rule align-top last:border-0">
                      <th scope="row" className="px-4 py-3 font-normal">{c.name}</th>
                      <td className="px-4 py-3 text-sm">{c.when}</td>
                      <td className="px-4 py-3 text-sm">{c.who}</td>
                      <td className="px-4 py-3">{c.status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      {(skip > 0 || bookings.data?.hasMore) && (
        <div className="flex justify-between gap-3 px-4 py-3">
          <button type="button" className={secondaryButton} disabled={skip === 0} onClick={() => setSkip(Math.max(skip - 25, 0))}>Previous</button>
          <button type="button" className={secondaryButton} disabled={!bookings.data?.hasMore} onClick={() => setSkip(skip + 25)}>Next</button>
        </div>
      )}
    </Card>
  );
}

export function EventTypeEditor({ type, business, onDone }: { type?: EditableEventType; business?: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [v, setV] = React.useState({
    title: type?.title ?? "", slug: type?.slug ?? "", description: type?.description ?? "", lengthInMinutes: String(type?.lengthInMinutes ?? 30),
    seatsPerSlot: type?.seatsPerSlot ? String(type.seatsPerSlot) : "", showAttendeeInfo: type?.showAttendeeInfo ?? false, showAvailabilityCount: type?.showAvailabilityCount ?? true,
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const invalid = useFirstInvalid();
  // It opens under the list of types, out of sight on a phone and under a long list: bring it, and the focus, into view.
  React.useEffect(() => {
    invalid.form.current?.focus({ preventScroll: true });
    invalid.form.current?.scrollIntoView?.({ block: "start" });
  }, [invalid.form]);
  const save = useMutation({
    mutationFn: (eventType: unknown) => saveCalEventTypeFn({ data: { eventType, ...(business ? { business } : {}) } }),
    onSuccess: async () => { await invalidateCal(queryClient); onDone(); },
  });
  const submit = () => {
    const checked = checkEventType({ ...v, ...(type ? { id: type.id } : {}) });
    if (!checked.ok) {
      invalid.refused();
      return setErrors(checked.errors);
    }
    setErrors({});
    return save.mutate(checked.value);
  };
  return (
    <form ref={invalid.form} tabIndex={-1} noValidate aria-label={type ? `Edit ${type.title}` : "New appointment type"} className="flex flex-col gap-4 border-t border-app-rule py-4 outline-none" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <FormField label="Title" required error={errors.title}>{(p) => <input {...p} className={fieldClass} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />}</FormField>
      <FormField label="Web address" hint={`/book/${slugify(v.slug || v.title) || "…"}`} error={errors.slug}>{(p) => <input {...p} className={fieldClass} value={v.slug} onChange={(e) => setV({ ...v, slug: e.target.value })} />}</FormField>
      <FormField label="Description">{(p) => <textarea {...p} className={fieldClass} maxLength={2000} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />}</FormField>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField label="Length (minutes)" required error={errors.lengthInMinutes}>{(p) => <input {...p} type="number" min={5} max={720} className={fieldClass} value={v.lengthInMinutes} onChange={(e) => setV({ ...v, lengthInMinutes: e.target.value })} />}</FormField>
        <FormField label="Seats per time" hint="Blank for one-to-one." error={errors.seatsPerSlot}>{(p) => <input {...p} type="number" min={1} className={fieldClass} value={v.seatsPerSlot} onChange={(e) => setV({ ...v, seatsPerSlot: e.target.value })} />}</FormField>
      </div>
      {v.seatsPerSlot && <Toggle label="Show seats left" description="Visitors see how many seats remain." checked={v.showAvailabilityCount} onCheckedChange={(on) => setV({ ...v, showAvailabilityCount: on })} />}
      {save.isError && <p role="alert" className="twc-error">{messageOf(save.error)}</p>}
      <div className="flex gap-2">
        <button type="submit" className={primaryButton} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</button>
        <button type="button" className={secondaryButton} onClick={onDone}>Close</button>
      </div>
    </form>
  );
}

/** A required number question is one the booking form can't ask. */
const unbookable = (t: EditableEventType) => t.fields.some((f) => f.type === "number" && f.required);

function EventTypesCard({ business }: { business?: string }) {
  const types = useQuery({ ...adminCalEventTypesQuery(business), retry: false });
  const [editing, setEditing] = React.useState<EditableEventType | "new" | null>(null);
  return (
    <Card title="Appointment types" subtitle={"What people can book at\u00a0/book"} action={<button type="button" className={primaryButton} onClick={() => setEditing("new")}>New type</button>}>
      {types.isError ? <InlineError message={messageOf(types.error)} onRetry={() => void types.refetch()} />
        : types.isPending ? <p role="status" className="p-4 text-sm text-app-muted">Loading…</p>
        : !types.data.length ? <div className="p-4"><EmptySlot icon="calendar">No appointment types yet.</EmptySlot></div>
        : (
          <ul>
            {types.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-app-rule px-4 py-3 last:border-0 max-lg:flex-col max-lg:items-start">
                <span className="min-w-0"><span className="font-display text-lg">{t.title}</span> <span className="text-sm wrap-anywhere text-app-muted max-lg:block">/book/{t.slug} · {t.lengthInMinutes} min{t.seatsPerSlot ? ` · ${t.seatsPerSlot} seats` : ""}</span></span>
                <span className="flex items-center gap-2 max-lg:flex-col max-lg:items-start max-lg:gap-3">
                  {(unbookable(t) || t.hidden) && <span className="flex flex-wrap gap-2">{unbookable(t) && <Chip tone="no">Required number field can’t be booked</Chip>}{t.hidden && <Chip>Hidden</Chip>}</span>}
                  <button type="button" className={secondaryButton} aria-label={`Edit ${t.title}`} onClick={() => setEditing(t)}>Edit</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      {editing && <EventTypeEditor key={editing === "new" ? "new" : editing.id} type={editing === "new" ? undefined : editing} business={business} onDone={() => setEditing(null)} />}
    </Card>
  );
}

/** /admin/appointments: Cal bookings and types. The headshot requests keep their own section. */
export function AppointmentsPanel() {
  const [business, setBusiness] = useAdminBusiness();
  return (
    <div id="appointments" className="flex flex-col gap-6">
      <BusinessSwitcher value={business} onChange={setBusiness} />
      <AdminBookingsTable business={business} />
      <EventTypesCard business={business} />
    </div>
  );
}
