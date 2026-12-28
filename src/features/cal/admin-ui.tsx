// The admin side of Cal, on the internal kit (twc-app.css). Every call is checked again by requireAdmin in cal.server.ts.
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "@/index";
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { FEED_RESIZE, resizeImage } from "@/app/resize-image";
import { linkClass, ring } from "@/app/layout/app-classes";
import { Card, Chip, EmptySlot, Toggle, type ChipTone } from "@/app/layout/app-ui";
import { useNarrow } from "@/app/layout/narrow";
import { askConfirm } from "@/app/layout/confirm";
import { errorMessage as messageOf } from "@/features/account/helpers";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { copySlug, placeFields } from "./event-copy";
import { matchCategory, nextWeekly, rsvpCsv, rsvpTotals, STATUS_LABEL, useAdminBusiness } from "./admin-state";
import { addCalRsvpFn, cancelCalEventFn, saveCalEventFn, saveCalEventTypeFn } from "./fns";
import {
  adminBusinessesQuery, adminCalBookingsQuery, adminCalEventsQuery, adminCalEventTypesQuery, adminCalRsvpsQuery, adminCalWaitlistQuery, invalidateCal,
} from "./queries";
import { formatRange, isoToWall, timeZones, wallToIso } from "./time";
import {
  checkEvent, checkEventType, checkRsvp, EVENT_ACCESS, EVENT_ACCESS_LABEL, EVENT_VISIBILITIES, MAX_PLUS_ONES, RSVP_PLACE_NAME, RSVP_PLACES, RSVP_STATUSES, slugify,
  type AdminBooking, type AdminCalEvent, type BookingStatusFilter, type EditableEventType, type EventAccess, type EventAccessKind, type EventMode, type EventTab, type EventVisibility, type RsvpPlace, type RsvpStatus,
} from "./types";
import {
  Button, ButtonLink, ConfirmDialog, CopyButton, Field, FileButton, type FilterOption, FilterPills, FormAlert, Input, Notice, Pager, QueryGate, Select, Table, Textarea, useToast,
} from "@/ui";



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
    <Field label="Business" className="max-w-70">
      <Select value={value ?? names.data[0]} onValueChange={onChange}>
        {names.data.map((n) => <option key={n} value={n}>{n}</option>)}
      </Select>
    </Field>
  );
}

/** Copies the event's public address, and says "Copied" on itself; its width never changes. */
export function PublicLinkCopy({ slug, title }: { slug: string; title?: string }) {
  return (
    <CopyButton className="whitespace-nowrap" value={() => `${window.location.origin}/events/${encodeURIComponent(slug)}`} failed="Couldn’t copy. The link is on the event’s public page.">
      Copy link{title && <span className="sr-only"> to {title}</span>}
    </CopyButton>
  );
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

/** A scheduled, upcoming event with people waiting and a seat free (or no limit on them any more): someone should be moved up. */
const spotForWaitlist = (e: AdminCalEvent) =>
  !e.rsvp && (e.waiting ?? 0) > 0 && e.status === "SCHEDULED" && Date.parse(e.endTime) > Date.now() && (e.capacity === null || (e.spotsLeft ?? 0) > 0);

/**
 * A table from 78rem (a date takes two lines); below it each event is a stacked row of a list, its controls at the row's
 * start.
 */
export function AdminEventsTable({ events, caption }: { events: AdminCalEvent[]; caption: string }) {
  const narrow = useNarrow();
  const cells = (e: AdminCalEvent) => {
    const [tone, label] = eventChip(e);
    const marks = [...(e.visibility !== "public" ? [VISIBILITY_LABEL[e.visibility]] : []), ...(e.rsvp ? [`RSVP on ${RSVP_PLACE_NAME[e.rsvp.place]}`] : [])];
    const going = <><span className="font-plex tabular-nums">{e.goingCount}{e.capacity !== null ? `\u202F/\u202F${e.capacity}` : ""}</span> going</>; // narrow spaces: a mono space is a full cell wide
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
          <ButtonLink variant="outline" size="compact" to="/admin/events/$uid" params={{ uid: e.uid }} className="whitespace-nowrap" aria-label={`Open ${e.title}`}>Open</ButtonLink>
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
    <Table label={caption} minWidth="44rem" columns={["Event", "When", "Status", "RSVPs", { head: "Actions", hidden: true }]}>
      <tbody>
        {events.map((e) => {
          const c = cells(e);
          return (
            <tr key={e.uid}>
              <th scope="row">{c.name}</th>
              <td className="text-sm">{c.when}</td>
              <td>{c.status}</td>
              <td>{c.counts}</td>
              <td><div className="flex gap-2">{c.actions}</div></td>
            </tr>
          );
        })}
      </tbody>
    </Table>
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
      action={<ButtonLink size="compact" to="/admin/events/new" className="shrink-0">New event</ButtonLink>}
    >
      <div className="flex flex-wrap items-end justify-between gap-4 px-4 py-3">
        <FilterPills label="Which events" size="sm" value={tab} onChange={pick} options={[{ value: "upcoming", label: "Upcoming" }, { value: "past", label: "Past" }]} />
        <BusinessSwitcher value={business} onChange={(b) => { setBusiness(b); setSkip(0); }} />
      </div>
      <QueryGate query={events} what="events" problem={messageOf(events.error)}>{({ events: list }) => !list.length
        ? <div className="p-4"><EmptySlot icon="calendar-days">{tab === "upcoming" ? "Nothing on the calendar yet. Add the first event." : "No past events yet."}</EmptySlot></div>
        : <AdminEventsTable events={list} caption={tab === "upcoming" ? "Upcoming events" : "Past events"} />}
      </QueryGate>
      {total > 25 && (
        <Pager label="Events pages" prev="Newer page" next="Next page" atStart={skip === 0} atEnd={skip + 25 >= total} onPrev={() => setSkip(Math.max(skip - 25, 0))} onNext={() => setSkip(skip + 25)} className="px-4 py-3 text-sm">
          {skip + 1}–{Math.min(skip + 25, total)} of {total}
        </Pager>
      )}
    </Card>
  );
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
  const [uploading, setUploading] = React.useState(false);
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
    const slug = d.slug || (template && !event ? copySlug(d.title, d.start) : "");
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
    <Field announce={false} label={label} hint={hint} error={errors[key]} required={required}>
      <Input value={d[key]} onChange={(e) => set(key, e.target.value)} />
    </Field>
  );
  return (
    <form ref={invalid.form} noValidate aria-label={event ? `Edit ${event.title}` : template ? `Copy of ${template.title}` : "New event"} className={cn("flex flex-col gap-5 py-4 max-sm:pb-0", clearOfBar)} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {template && !event && <p className="text-sm">A copy of <strong>{template.title}</strong>, a week on. Check the date, then create it; its RSVPs and waitlist stay with the original.</p>}
      {text("title", "Title", undefined, true)}
      {text("slug", "Web address", d.slug ? `/events/${slugify(d.slug)}` : template && !event ? "Made from the title and date when left blank." : "Made from the title when left blank.")}
      <Field announce={false} label="Description" hint="Plain text. Line breaks are kept." error={errors.description}>
        <Textarea maxLength={10_000} value={d.description} onChange={(e) => set("description", e.target.value)} />
      </Field>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field announce={false} label="Starts" required error={errors.startTime}>
          <Input type="datetime-local" value={d.start} onChange={(e) => set("start", e.target.value)} />
        </Field>
        <Field announce={false} label="Ends" required error={errors.endTime}>
          <Input type="datetime-local" value={d.end} onChange={(e) => set("end", e.target.value)} />
        </Field>
      </div>
      <Field announce={false} label="Time zone" hint="The times above are read in this zone." error={errors.timeZone}>
        <Select value={d.timeZone} onValueChange={(zone) => set("timeZone", zone)}>{zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}</Select>
      </Field>
      <Field announce={false} label="How people come" error={errors.mode}>
        <Select value={d.mode} onValueChange={(mode) => set("mode", mode as EventMode)}>
            <option value="in_person">In person</option>
            <option value="online">Online</option>
            <option value="hybrid">In person and online</option>
          </Select>
      </Field>
      {base && !base.placeKept && base.location && (
        <p className="text-sm">Filled in from its old location, “{base.location}”. Check these before you save: what you save here is what visitors are shown.</p>
      )}
      {d.mode !== "online" && text("address", "Address", "Shown to everyone, with a map link.", d.mode === "hybrid")}
      {d.mode !== "in_person" && text("joinDetails", "Joining details", "The call’s link or dial-in. Only members, admins and guests who RSVP Going or Maybe get it; with tickets sold here, only ticket holders and whoever you add.")}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field announce={false} label="Category" hint={known.length ? "Pick one in use, or type a new one." : undefined} error={errors.category}>
          {(p) => (
            <>
              <Input {...p} list={listId} autoComplete="off" value={d.category} onChange={(e) => set("category", e.target.value)} />
              <datalist id={listId}>{known.map((c) => <option key={c} value={c} />)}</datalist>
            </>
          )}
        </Field>
        <Field announce={false} label="Capacity" hint="Blank means unlimited." error={errors.capacity}>
          <Input type="number" min={1} value={d.capacity} onChange={(e) => set("capacity", e.target.value)} />
        </Field>
      </div>
      {text("coverImageUrl", "Cover image address", "An https:// image link, or upload one below.")}
      <CoverUpload stored={event?.coverImageUrl} onUploaded={(url) => set("coverImageUrl", url)} onBusy={setUploading} />
      <Field announce={false} label="Who can see it" hint={VISIBILITY_HINT[d.visibility]} error={errors.visibility}>
        <Select value={d.visibility} onValueChange={(v) => set("visibility", v as EventVisibility)}>
            {EVENT_VISIBILITIES.map((v) => <option key={v} value={v}>{VISIBILITY_LABEL[v]}</option>)}
          </Select>
      </Field>
      <Field announce={false} label="Who it’s for" hint={ACCESS_HINT[d.access]} error={errors.access}>
        <Select value={d.access} onValueChange={(v) => set("access", v as EventAccessKind | "")}>
            <option value="">Not said</option>
            {EVENT_ACCESS.map((k) => <option key={k} value={k}>{EVENT_ACCESS_LABEL[k]}</option>)}
          </Select>
      </Field>
      {d.access === "ticketed" && (
        <>
          {text("memberPrice", "Member price", "Such as 30 or $12.50, or as it should read. Leave it blank and no member price is shown.")}
          {text("guestPrice", "Guest price", "Such as 45 or $12.50, or as it should read. Leave it blank and no guest price is shown; sold online, no guest ticket is offered.")}
          <Toggle label="Paid at the door" description="Members and guests RSVP here as usual, and the page says “Pay at the door” instead of “Tickets open soon”. Nothing is charged here." checked={d.atDoor} onCheckedChange={(on) => { set("atDoor", on); if (on) set("online", false); }} />
          <Toggle label="Sell tickets online" description="Members and guests buy a ticket here with a card, and buying it is their RSVP. Each price must be an amount. Until card payments are switched on, the page still says “Tickets open soon”." checked={d.online} onCheckedChange={(on) => { set("online", on); if (on) set("atDoor", false); }} />
        </>
      )}
      <Field label="Where people RSVP" hint={d.rsvpPlace === "site" ? "On the event’s page here." : `The event’s page links there. If the time or place changes, change it on ${RSVP_PLACE_NAME[d.rsvpPlace]} too.`}>
        <Select value={d.rsvpPlace} onValueChange={(v) => set("rsvpPlace", v as RsvpPlace | "site")}>
            <option value="site">On this site</option>
            {RSVP_PLACES.map((place) => <option key={place} value={place}>{RSVP_PLACE_NAME[place]}</option>)}
          </Select>
      </Field>
      {d.rsvpPlace !== "site" && (
        <>
          {text("rsvpUrl", `${RSVP_PLACE_NAME[d.rsvpPlace]} RSVP link`, "The event’s https:// link.", true)}
          {d.rsvpPlace === "luma" && text("lumaId", "Luma embed code", "Optional. Paste Luma’s embed code or event ID (evt-…) and people can answer without leaving the page.")}
          {d.visibility === "members" && <p className="text-sm">Anyone with the {RSVP_PLACE_NAME[d.rsvpPlace]} link can open it there: it doesn’t know who is a member.</p>}
          {event && !event.rsvp && event.goingCount + event.maybeCount + (event.waiting ?? 0) > 0 && (
            <Notice tone="pending" className="text-sm">
              {event.goingCount} going, {event.maybeCount} maybe and {event.waiting ?? 0} on the waitlist already answered here. Nothing is moved or deleted, and they aren’t told: ask them to RSVP on {RSVP_PLACE_NAME[d.rsvpPlace]}.
            </Notice>
          )}
        </>
      )}
      <Toggle label="Show who’s coming" description="First names on the public page." checked={d.showAttendees} onCheckedChange={(on) => set("showAttendees", on)} />
      {/* On phones Save stays at the window's foot for as long as the form is in view, with what
          stops it right above. `bg-`: a Card's rows take the side padding off a form's direct children without one. */}
      <div className="flex flex-col items-start gap-5 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-5 max-sm:gap-3 max-sm:border-t max-sm:border-ink max-sm:bg-sb-ground max-sm:px-5 max-sm:py-4">
        {moved && (
          <Notice tone="pending" role="alert" className="w-full" action={<Button variant="outline" size="compact" onClick={loadLatest}>Load the latest</Button>}>
            <p className="text-sm"><strong>This event changed since you opened it.</strong> What you typed is still here, and saving it would undo that change. Copy anything you want to keep, then load the latest.</p>
          </Notice>
        )}
        {save.isError && !moved && <FormAlert className="w-full">{messageOf(save.error)}</FormAlert>}
        <Button type="submit" busy={save.isPending} busyLabel="Saving…" disabled={moved || uploading}>{event ? "Save changes" : d.visibility === "draft" ? "Save draft" : "Create and publish"}</Button>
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
function CoverUpload({ onUploaded, onBusy, stored }: { onUploaded: (url: string) => void; /** Save waits for it: an event saved meanwhile would have no cover. */ onBusy: (busy: boolean) => void; /** The saved event's cover: once it is the one uploaded, nothing is left to save. */ stored?: string | null }) {
  const id = React.useId();
  const [state, setState] = React.useState<{ busy?: boolean; name?: string; url?: string; error?: string }>({});
  const pick = async (picked: File | undefined) => {
    if (!picked) return;
    if (!COVER_TYPES.includes(picked.type)) return setState({ error: "Please choose a JPG, PNG or WebP image." });
    setState({ busy: true, name: picked.name });
    onBusy(true);
    try {
      const file = await resizeImage(picked, FEED_RESIZE);
      if (file.size > 5 * 1024 * 1024) throw new Error("That image is over 5 MB. Please choose a smaller one.");
      const form = new FormData();
      form.set("kind", "event-cover");
      form.set("file", file);
      const { url } = await postApi<{ url: string }>("/api/images", form);
      onUploaded(url);
      setState({ name: picked.name, url });
    } catch (error) {
      setState({ error: messageOf(error) });
    } finally {
      onBusy(false);
    }
    return undefined;
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <FileButton id={id} label="Upload a cover" busy={state.busy} busyLabel="Uploading…" accept={COVER_TYPES.join(",")} aria-describedby={`${id}-hint`} onFiles={([file]) => void pick(file)} />
        {state.name && <span className="min-w-0 text-sm font-medium break-all">{state.name}</span>}
      </div>
      <p id={`${id}-hint`} role="status" className="twc-hint">
        {state.busy ? "Uploading…" : state.name && !(state.url && stored?.endsWith(state.url)) ? "Uploaded. Save to use it." : "JPG, PNG or WebP. It’s stored on this site."}
      </p>
      {state.error && <FormAlert>{state.error}</FormAlert>}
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
    <Notice tone="pending" action={
      <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
        <Button variant="outline" size="compact" busy={publish.isPending && publish.variables === "members"} busyLabel="Publishing…" disabled={publish.isPending && publish.variables !== "members"} onClick={() => publish.mutate("members")}>Publish to members only</Button>
        <Button busy={publish.isPending && publish.variables === "public"} busyLabel="Publishing…" disabled={publish.isPending && publish.variables !== "public"} onClick={() => publish.mutate("public")}>Publish</Button>
      </div>
    }>
      <p className="text-sm"><strong>Not published.</strong> It isn’t on the calendar or in search, and only admins can open it.</p>
      {publish.isError && <FormAlert className="w-full">{messageOf(publish.error)}</FormAlert>}
    </Notice>
  );
}

/** A cancelled event says so above its page, and whether anyone is still to be told (`cancelUnfinished`). */
export function CancelledBar({ event }: { event: AdminCalEvent }) {
  if (event.status !== "CANCELLED") return null;
  return (
    <Notice tone="pending">
      <p className="text-sm"><strong>Cancelled.</strong> {event.cancelUnfinished
        ? "The site has no record of telling the people on it, or of refunding tickets paid online. Finish cancelling does both."
        : "Nobody can RSVP, and changes here email nobody."}</p>
    </Notice>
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
  // Cancelled, the button goes; the dialog closes and the note stays. One whose people the site never told keeps a way to finish it.
  const gone = event.status === "CANCELLED" && !event.cancelUnfinished;
  const finish = !!event.cancelUnfinished;
  const ended = Date.parse(event.endTime) <= Date.now();
  // Nobody going, maybe or waiting, and no ticket paid online: nobody to email, so no note and no promise of one (ADM-8).
  const nobody = event.goingCount + event.maybeCount + (event.waiting ?? 0) === 0 && !event.access?.online;
  const emails = !ended && !nobody;
  return (
    <>
      {!gone && <Button variant="danger" size="compact" className="max-sm:bg-transparent max-sm:text-danger" onClick={() => { cancel.reset(); setOpen(true); }}>{finish ? "Finish cancelling" : "Cancel event"}</Button>}
      <ConfirmDialog
        form open={open} title={finish ? `Finish cancelling ${event.title}?` : `Cancel ${event.title}?`} confirmLabel={emails ? (finish ? "Email everyone" : "Cancel and email") : finish ? "Finish cancelling" : "Cancel event"} cancelLabel={finish ? "Not now" : "Keep it"} danger busy={cancel.isPending}
        onClose={() => setOpen(false)} onConfirm={() => cancel.mutate()} error={cancel.isError && messageOf(cancel.error)}
      >
        <p>{finish ? "The calendar already has it cancelled." : "It stays on the calendar marked cancelled, and no one can RSVP."} {event.goingCount} {event.goingCount === 1 ? "person is" : "people are"} going. A friend a member has invited who hasn’t accepted yet is told by email, and so is the member.</p>
        {event.rsvp && <p>Guests on {RSVP_PLACE_NAME[event.rsvp.place]} must be told there.</p>}
        {event.access?.online && <p>Every ticket paid online is refunded in full, and its email says so.</p>}
        {emails && (
          <Field label="A note for them (optional)" hint="Everyone going, maybe or on the waitlist gets an email saying it’s cancelled, with this note.">
            <Textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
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
      <Button size="compact" onClick={() => { add.reset(); setOpen(true); }}>Add an RSVP</Button>
      <ConfirmDialog form open={open} title="Add an RSVP" confirmLabel="Add RSVP" cancelLabel="Close" busy={add.isPending} error={add.isError && messageOf(add.error)} onClose={() => setOpen(false)} onConfirm={submit}>
        <p className="text-sm">An email that already answered is updated.</p>
        <Field label="Name" required error={errors.name}><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Email" required error={errors.email}><Input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label="Answer">
          <Select value={v.status} onValueChange={(status) => setV({ ...v, status: status as RsvpStatus })}>{RSVP_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</Select>
        </Field>
        <Field label="Guests" error={errors.plusOnes}><Input type="number" min={0} max={MAX_PLUS_ONES} value={v.plusOnes} onChange={(e) => setV({ ...v, plusOnes: e.target.value })} /></Field>
        <Field label="Note" error={errors.note}><Textarea value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></Field>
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
      action={event.rsvp || event.status === "CANCELLED" ? undefined : <AddRsvpDialog event={event} business={business} />}
    >
      {event.rsvp && <p className="px-4 pt-3 text-sm">People RSVP on {RSVP_PLACE_NAME[event.rsvp.place]}. This list is who answered here before.</p>}
      {/* Stacked, nothing to filter or download is no row of controls. */}
      {(!narrow || rows.length > 0) && <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-3">
        <Field label="Show" className="max-w-50">
          <Select value={filter} onValueChange={(next) => setFilter(next as RsvpStatus | "ALL")}>
              <option value="ALL">Everyone ({rows.length})</option>
              {RSVP_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </Select>
        </Field>
        <Button variant="outline" size="compact" disabled={!shown.length} onClick={download}>Download CSV</Button>
      </div>}
      <QueryGate query={rsvps} what="RSVPs" problem={messageOf(rsvps.error)}>{!shown.length ? <Nothing narrow={narrow}>No RSVPs here yet.</Nothing>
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
          <Table label="RSVP list" caption={`RSVPs for ${event.title}`} minWidth="36rem" columns={["Name", "Email", "Answer", { head: "Guests", num: true }, "Note"]}>
            <tbody>
              {shown.map((r) => (
                <tr key={r.uid}>
                  <th scope="row">{r.name}</th>
                  <td><a className={linkClass} href={`mailto:${encodeURIComponent(r.email)}`}>{r.email}</a></td>
                  <td><Chip tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Chip></td>
                  <td data-num>{r.plusOnes}</td>
                  <td className="max-w-70 text-sm break-words whitespace-pre-line">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </QueryGate>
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
    mutationFn: ({ over, ...person }: { name: string; email: string; over: boolean }) =>
      addCalRsvpFn({ data: { uid: event.uid, rsvp: { ...person, status: "GOING" }, waitlisted: true, ...(over && { over }), ...(business ? { business } : {}) } }),
    // A refusal too: she may have left the list, which is then read again.
    onSettled: () => invalidateCal(queryClient),
  });
  const noRoom = event.capacity !== null && event.spotsLeft !== null && event.spotsLeft < 1;
  const addAsGoing = async (r: { name: string; email: string }) => {
    const ask = () => askConfirm(`This event is full. Add ${r.name} anyway, over its ${event.capacity === null ? "" : `${event.capacity} `}spots?`, "Add as going");
    const person = { name: r.name, email: r.email };
    if (noRoom && !(await ask())) return;
    add.mutate({ ...person, over: noRoom }, {
      // It filled up since this page was drawn: the same question, then her answer.
      onError: (error) => {
        if (!noRoom && error instanceof Refusal && error.code === "EVENT_FULL") void ask().then((yes) => { if (yes) add.mutate({ ...person, over: true }); });
      },
    });
  };
  const rows = list.data ?? [];
  return (
    <Card title="Waitlist" subtitle={rows.length ? `${rows.length} waiting, first come first` : "Nobody is waiting"}>
      {rows.length > 0 && spotForWaitlist({ ...event, waiting: rows.length }) && (
        <Notice tone="pending" className="mx-4 mt-3 text-sm max-sm:mx-0">
          {event.capacity === null ? "This event has no limit on spots now." : event.spotsLeft === 1 ? "A spot is open." : `${event.spotsLeft} spots are open.`} Add the first in line as going, then let her know.
        </Notice>
      )}
      {add.isError && <FormAlert className="mx-4 mt-3">{messageOf(add.error)}</FormAlert>}
      <QueryGate query={list} what="the waitlist" problem={messageOf(list.error)}>{!rows.length ? <Nothing narrow={narrow}>When the event is full, people can join the waitlist from its page.</Nothing>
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
                {!event.rsvp && event.status !== "CANCELLED" && (
                  <Button
                    variant="outline" size="compact" busy={add.isPending && add.variables?.email === r.email} busyLabel="Adding…"
                    disabled={add.isPending && add.variables?.email !== r.email} onClick={() => void addAsGoing(r)}
                  >
                    Add as going<span className="sr-only">: {r.name}</span>
                  </Button>
                )}
              </li>
            ))}
          </ol>
        )}
      </QueryGate>
    </Card>
  );
}

const BOOKING_TABS: FilterOption<BookingStatusFilter>[] = [
  { value: "upcoming", label: "Upcoming" }, { value: "unconfirmed", label: "Unconfirmed" }, { value: "past", label: "Past" }, { value: "cancelled", label: "Cancelled" },
];

export function AdminBookingsTable({ business }: { business?: string }) {
  const [status, setStatus] = React.useState<BookingStatusFilter>("upcoming");
  const [skip, setSkip] = React.useState(0);
  const [forBusiness, setForBusiness] = React.useState(business);
  if (forBusiness !== business) { setForBusiness(business); setSkip(0); }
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
      <div className="px-4 py-3"><FilterPills label="Which bookings" size="sm" fills value={status} onChange={(next) => { setStatus(next); setSkip(0); }} options={BOOKING_TABS} /></div>
      <QueryGate query={bookings} what="bookings" problem={messageOf(bookings.error)}>{({ bookings: list }) => !list.length ? <div className="p-4"><EmptySlot icon="calendar">Nothing here.</EmptySlot></div>
        : narrow ? <ul role="list" aria-label="Bookings">{list.map((b) => { const c = cells(b); return <li key={b.uid} className={stackedRow}><div className="min-w-0">{c.name}</div><p className="text-sm">{c.when}</p><div className="flex min-w-0 flex-col gap-1.5 text-sm">{c.who}</div><div>{c.status}</div></li>; })}</ul>
        : (
          <Table label="Bookings" minWidth="38rem" columns={["Appointment", "When", "Who", "Status"]}>
            <tbody>
              {list.map((b) => {
                const c = cells(b);
                return (
                  <tr key={b.uid}>
                    <th scope="row">{c.name}</th>
                    <td className="text-sm">{c.when}</td>
                    <td className="text-sm">{c.who}</td>
                    <td>{c.status}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </QueryGate>
      {(skip > 0 || bookings.data?.hasMore) && (
        <Pager label="Bookings pages" prev="Previous" next="Next" atStart={skip === 0} atEnd={!bookings.data?.hasMore} onPrev={() => setSkip(Math.max(skip - 25, 0))} onNext={() => setSkip(skip + 25)} className="px-4 py-3" />
      )}
    </Card>
  );
}

export function EventTypeEditor({ type, business, onDone, onClose = onDone, onDirty }: {
  type?: EditableEventType; business?: string; onDone: () => void; onClose?: () => void; onDirty?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [stored] = React.useState({
    title: type?.title ?? "", slug: type?.slug ?? "", description: type?.description ?? "", lengthInMinutes: String(type?.lengthInMinutes ?? 30),
    seatsPerSlot: type?.seatsPerSlot ? String(type.seatsPerSlot) : "", showAttendeeInfo: type?.showAttendeeInfo ?? false, showAvailabilityCount: type?.showAvailabilityCount ?? true,
  });
  const [v, setV] = React.useState(stored);
  const dirty = JSON.stringify(v) !== JSON.stringify(stored);
  useUnsavedGuard(dirty, "this appointment type");
  React.useEffect(() => { onDirty?.(dirty); return () => onDirty?.(false); }, [dirty, onDirty]);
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
      <Field announce={false} label="Title" required error={errors.title}><Input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
      <Field announce={false} label="Web address" hint={`/book/${slugify(v.slug || v.title) || "…"}`} error={errors.slug}><Input value={v.slug} onChange={(e) => setV({ ...v, slug: e.target.value })} /></Field>
      <Field label="Description"><Textarea maxLength={2000} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field announce={false} label="Length (minutes)" required error={errors.lengthInMinutes}><Input type="number" min={5} max={720} value={v.lengthInMinutes} onChange={(e) => setV({ ...v, lengthInMinutes: e.target.value })} /></Field>
        <Field announce={false} label="Seats per time" hint="Blank for one-to-one." error={errors.seatsPerSlot}><Input type="number" min={1} value={v.seatsPerSlot} onChange={(e) => setV({ ...v, seatsPerSlot: e.target.value })} /></Field>
      </div>
      {v.seatsPerSlot && <Toggle label="Show seats left" description="Visitors see how many seats remain." checked={v.showAvailabilityCount} onCheckedChange={(on) => setV({ ...v, showAvailabilityCount: on })} />}
      {save.isError && <FormAlert>{messageOf(save.error)}</FormAlert>}
      <div className="flex gap-2">
        <Button type="submit" size="compact" busy={save.isPending} busyLabel="Saving…">Save</Button>
        <Button variant="outline" size="compact" onClick={onClose}>Close</Button>
      </div>
    </form>
  );
}

/** A required number question is one the booking form can't ask. */
const unbookable = (t: EditableEventType) => t.fields.some((f) => f.type === "number" && f.required);

function EventTypesCard({ business }: { business?: string }) {
  const types = useQuery({ ...adminCalEventTypesQuery(business), retry: false });
  const [editing, setEditing] = React.useState<EditableEventType | "new" | null>(null);
  const [dirty, setDirty] = React.useState(false);
  // Another type, or Close, drops what she typed in this one: asked first.
  const open = async (next: EditableEventType | "new" | null) => {
    const same = next !== null && editing !== null && (next === "new" ? editing === "new" : editing !== "new" && next.id === editing.id);
    if (same || (dirty && !(await askConfirm("Drop your changes to this appointment type? They haven’t been saved.", "Drop them", true, "Keep editing")))) return;
    // With it, not after it: the closing editor says so only once it is gone, and New type pressed before that would ask again.
    setDirty(false);
    setEditing(next);
  };
  return (
    <Card title="Appointment types" subtitle={"What people can book at\u00a0/book"} action={<Button size="compact" onClick={() => void open("new")}>New type</Button>}>
      <QueryGate query={types} what="appointment types" problem={messageOf(types.error)}>{(list) => !list.length ? <div className="p-4"><EmptySlot icon="calendar">No appointment types yet.</EmptySlot></div>
        : (
          <ul>
            {list.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-app-rule px-4 py-3 last:border-0 max-lg:flex-col max-lg:items-start">
                <span className="min-w-0"><span className="font-display text-lg">{t.title}</span> <span className="text-sm wrap-anywhere text-app-muted max-lg:block">/book/{t.slug} · {t.lengthInMinutes} min{t.seatsPerSlot ? ` · ${t.seatsPerSlot} seats` : ""}</span></span>
                <span className="flex items-center gap-2 max-lg:flex-col max-lg:items-start max-lg:gap-3">
                  {(unbookable(t) || t.hidden) && <span className="flex flex-wrap gap-2">{unbookable(t) && <Chip tone="no">Required number field can’t be booked</Chip>}{t.hidden && <Chip>Hidden</Chip>}</span>}
                  <Button variant="outline" size="compact" aria-label={`Edit ${t.title}`} onClick={() => void open(t)}>Edit</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryGate>
      {editing && <EventTypeEditor key={editing === "new" ? "new" : editing.id} type={editing === "new" ? undefined : editing} business={business} onDone={() => setEditing(null)} onClose={() => void open(null)} onDirty={setDirty} />}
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
