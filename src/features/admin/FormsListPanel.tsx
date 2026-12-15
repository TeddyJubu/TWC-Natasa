// /admin/forms: every form as a card, your own /f/… forms first (with New form, Duplicate and Delete), then the site's
// built-in ones. A card opens its form's edit page (FormPage.tsx).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { askConfirm } from "@/app/layout/confirm";
import { Button, Field, Icon, IconButton, Input, QueryGate, TextAnchor } from "@/ui";
import { starterQuestions } from "@/features/forms/form-draft";
import { BUILT_IN_COPIES } from "@/features/forms/built-in-copies";
import { adminFormResponsesQuery, useCreateAdminForm, useDeleteAdminForm, type AdminForm } from "@/features/forms/queries";
import { BUILT_IN, BUILT_IN_INFO, isCopyForm, type BuiltIn } from "@/features/form-copy/manifest";
import { adminFormsStateQuery } from "@/features/forms-state/queries";
import { formatDate } from "./format";
import { FormStatusChip, MutationError, SectionHead, Ticket } from "./kit";
import { formPath, liftCard, meta } from "./kit-shared";

/**
 * One form as a ticket. The whole card opens its edit page (the heading's link stretches over it); `onDuplicate` and
 * `onDelete` add copy and trash buttons raised above that link.
 */
export function FormCard({ id, title, status, where, note, stub, onDuplicate, onDelete, deleting }: { id: string; title: string; status: string; where?: string; note?: string; stub: React.ReactNode; onDuplicate?: () => void; onDelete?: () => void; deleting?: boolean }) {
  const headingId = `form-card-${id}`;
  return (
    <article aria-labelledby={headingId} className={liftCard}>
      <Ticket className="h-full"
        stub={(
          <div className="flex items-center justify-between gap-3 text-[13px] text-app-muted">
            <span className="min-w-0">{stub}</span>
            <Icon name="arrow-right" className="size-4 text-ink transition-transform duration-(--ui-dur-fast) group-hover:translate-x-0.5 motion-reduce:transition-none" />
          </div>
        )}>
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <h3 id={headingId} className="min-w-0 font-display text-[22px]/[1.2] break-words text-ink">
            <Link to="/admin/forms/$formId" params={{ formId: id }} className="outline-none after:absolute after:inset-0 after:content-['']">{title}</Link>
          </h3>
          {/* On phones its own row, whatever the title's length: the status, then 44px buttons at the card's edge. */}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 max-sm:-mr-3.5 max-sm:min-h-11 max-sm:w-[calc(100%+0.875rem)] max-sm:gap-0">
            <FormStatusChip status={status} />
            <span aria-hidden className="grow sm:hidden" />
            {onDuplicate && (
              <IconButton look="plain" label={`Duplicate ${title}`} onClick={onDuplicate} className="relative z-10 max-sm:m-0 max-sm:size-11">
                <Icon name="copy" className="size-4" />
              </IconButton>
            )}
            {onDelete && (
              <IconButton look="plain" label={`Delete ${title}`} disabled={deleting} onClick={onDelete} className="relative z-10 max-sm:m-0 max-sm:size-11">
                <Icon name="trash" className="size-4" />
              </IconButton>
            )}
          </div>
        </div>
        {where && <p className="twc-index wrap-anywhere">{where}</p>}
        {note && <p className={meta}>{note}</p>}
      </Ticket>
    </article>
  );
}

/** The dashed tile at the end of your forms that opens New form. */
export function NewFormTile({ open, controls, onClick, ref }: { open: boolean; /** The New form panel's id. */ controls: string; onClick: () => void; ref?: React.Ref<HTMLButtonElement> }) {
  return (
    // eslint-disable-next-line no-restricted-syntax -- the dashed New form tile, a card of the forms grid
    <button ref={ref} type="button" aria-expanded={open} aria-controls={controls} onClick={onClick}
      className="group flex min-h-40 rounded-[1px] text-ink outline-offset-2 focus-visible:outline-2 focus-visible:outline-app-accent">
      <span className="flex flex-1 flex-col items-center justify-center gap-3 border-[1.5px] border-dashed border-ink p-5 transition-colors duration-(--ui-dur-fast) group-hover:bg-air-sky group-active:bg-air-sky group-aria-expanded:border-solid group-aria-expanded:bg-air-sky motion-reduce:transition-none">
        <span aria-hidden className="grid size-11 place-items-center rounded-full bg-ink text-app transition-[scale,rotate] duration-(--ui-dur) ease-snap group-hover:scale-105 group-active:scale-95 group-aria-expanded:rotate-45 motion-reduce:transition-none"><Icon name="plus" className="size-5" /></span>
        <span className="font-display text-[22px]/[1.2]">New form</span>
      </span>
    </button>
  );
}

const cardGrid = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";
/** Built-in forms with a page to edit; the newsletter has none, so it is a note under them. */
const LISTED_BUILT_IN = BUILT_IN.filter((kind) => kind !== "newsletter");

/** Your own /f/… forms first (the ones you change), then the site's built-in forms. */
export function FormsListPanel() {
  const states = useQuery(adminFormsStateQuery);
  const forms = useQuery(adminFormResponsesQuery);
  // false: folded; true: a new form; a source: a copy of it.
  const [adding, setAdding] = React.useState<boolean | FormSource>(false);
  const remove = useDeleteAdminForm();
  const tile = React.useRef<HTMLButtonElement>(null);
  const panelId = React.useId();
  const confirmDelete = async (f: AdminForm) => {
    const answers = f.total === 0 ? "" : ` Its ${f.total === 1 ? "answer goes" : `${f.total} answers go`} with it; download the CSV first if you want to keep them.`;
    if (await askConfirm(`Delete “${f.name}” for good?${answers} Its /f/${f.slug} link will stop working.`, "Delete form", true)) { remove.mutate(f.id); tile.current?.focus(); }
  };
  const custom = forms.data ?? [];
  const open = (kind: "application" | "review") => (states.data?.find((s) => s.kind === kind)?.open === false ? "closed" : "open");
  const status: Record<BuiltIn, string> = { application: open("application"), review: open("review"), contact: "always_on", partnership: "always_on", newsletter: "no_page" };
  const total = custom.reduce((n, f) => n + f.total, 0);
  const close = () => { setAdding(false); tile.current?.focus(); };
  return (
    <div id="forms" className="flex scroll-mt-28 flex-col gap-12">
      <section aria-labelledby="forms-yours" className="flex flex-col gap-4">
        <SectionHead id="forms-yours" title="Your forms">
          {forms.data && custom.length > 0
            ? `${custom.length === 1 ? "1 form" : `${custom.length} forms`} at /f/…, ${total === 1 ? "1 answer" : `${total} answers`} in all.`
            : "Forms you make, each at its own /f/… link: RSVPs, sign-ups, surveys."}
        </SectionHead>
        <QueryGate query={forms} what="your forms">
          <div className={cardGrid}>
            {custom.map((f) => (
              <FormCard key={f.id} id={f.id} title={f.name} status={f.state} where={formPath(f.slug)}
                onDuplicate={() => setAdding(f)} onDelete={() => confirmDelete(f)} deleting={remove.isPending}
                stub={<><span className="font-display text-lg/none text-ink tabular-nums">{f.total}</span> {f.total === 1 ? "answer" : "answers"}{f.newest_at && <> · <span className="whitespace-nowrap">newest {formatDate(f.newest_at)}</span></>}</>} />
            ))}
            <NewFormTile ref={tile} open={adding === true} controls={panelId} onClick={() => (adding ? close() : setAdding(true))} />
          </div>
          <MutationError mutation={remove} />
          {adding && <NewFormPanel id={panelId} key={adding === true ? "new" : adding.name} from={adding === true ? undefined : adding} onClose={close} />}
        </QueryGate>
      </section>
      <section aria-labelledby="forms-built-in" className="flex flex-col gap-4">
        <SectionHead id="forms-built-in" title="Built-in forms">The site’s own forms. Change their wording, or open and close the two that can close.</SectionHead>
        <div className={cardGrid}>
          {LISTED_BUILT_IN.map((kind) => {
            const info = BUILT_IN_INFO[kind];
            return <FormCard key={kind} id={kind} title={info.title} status={status[kind]} where={info.href}
              onDuplicate={isCopyForm(kind) ? () => setAdding({ name: info.title, ...BUILT_IN_COPIES[kind] }) : undefined}
              note={status[kind] === "always_on" ? undefined : info.note} stub={<>Answers in {info.answers[0]}</>} />;
          })}
        </div>
        <p className={meta}>
          Newsletter sign-ups come from the letter’s form, on the home page among others, and from the membership application. See them in{" "}
          <TextAnchor href={BUILT_IN_INFO.newsletter.answers[1]}>{BUILT_IN_INFO.newsletter.answers[0]}</TextAnchor>.
        </p>
      </section>
    </div>
  );
}

/** A link name from a form name: what checkQuestions' slug rules accept (a–z, 0–9, single hyphens, ≤ 40). */
const slugFrom = (name: string) =>
  name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");

/** What a copy is made from: a custom form, or a built-in form's template (`built-in-copies.ts`). */
export type FormSource = Pick<AdminForm, "name" | "intro" | "thanks" | "questions"> & Partial<Pick<AdminForm, "closed_message" | "one_per_email" | "max_responses" | "confirm">>;

/**
 * Name and web address only; the form is made closed with name + email questions, then opens on its Questions tab.
 * With `from`, it is a copy of that form: its words, questions and settings, but closed, unscheduled and with no answers.
 */
export function NewFormPanel({ id, from, onClose }: { /** For the button that opens it (`aria-controls`). */ id?: string; from?: FormSource; onClose: () => void }) {
  const fieldId = React.useId();
  const save = useCreateAdminForm();
  const navigate = useNavigate();
  const [name, setName] = React.useState(from ? `${from.name} (copy)`.slice(0, 80) : "");
  const [slug, setSlug] = React.useState<string | null>(null);
  const address = slug ?? slugFrom(name);
  const first = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { first.current?.focus(); }, []);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    // ponytail: the schedule isn't copied — an old form's dates are usually past; set new ones in Settings.
    const body = from
      ? { intro: from.intro, thanks: from.thanks, closed_message: from.closed_message ?? "", one_per_email: from.one_per_email ?? false,
          max_responses: from.max_responses ?? null, confirm: from.confirm ?? false, questions: from.questions }
      : { intro: "", thanks: "", closed_message: "", one_per_email: false, questions: starterQuestions() };
    save.mutate(
      { ...body, name: name.trim(), slug: address, open: false },
      { onSuccess: ({ id }) => { onClose(); void navigate({ to: "/admin/forms/$formId", params: { formId: id }, search: { tab: "questions" } }); } },
    );
  };
  return (
    <form id={id} aria-label={from ? `Duplicate ${from.name}` : "New form"} onSubmit={submit} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      className="flex animate-[ui-save-in_var(--ui-dur)_var(--ui-ease)] flex-col gap-5 rounded-md bg-app p-5 shadow-[inset_0_0_0_1px_var(--color-app-line)] motion-reduce:animate-none sm:p-7">
      <h3 className="font-display text-[26px]/[1.2] text-ink">{from ? `Duplicate “${from.name}”` : "New form"}</h3>
      <div className="grid gap-5 md:grid-cols-2">
        <Field id={`${fieldId}-name`} label="Name">
          <Input ref={first} required maxLength={80} value={name} disabled={save.isPending} placeholder="Supper club RSVP"
            onChange={(e) => setName(e.currentTarget.value)} />
        </Field>
        <Field id={`${fieldId}-slug`} label="Web address" hint={`The form’s link: /f/${address || "…"}`}>
          <Input required maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={address} disabled={save.isPending}
            onChange={(e) => setSlug(e.currentTarget.value)} />
        </Field>
      </div>
      <p className={meta}>{from
        ? "It copies the words, questions and settings — not the answers, schedule, consent statements or newsletter sign-up — and starts closed until you open it in Settings."
        : "It starts closed with two questions, your name and email, so nobody sees it until you open it in Settings."}</p>
      <MutationError mutation={save} />
      <div className="flex flex-wrap gap-2.5">
        <Button type="submit" size="compact" busy={save.isPending} busyLabel={from ? "Duplicating…" : "Creating…"}>{from ? "Duplicate form" : "Create form"}</Button>
        <Button variant="outline" size="compact" disabled={save.isPending} onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
