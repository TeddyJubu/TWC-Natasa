// /admin/forms/<id>: one form's edit page. A built-in form edits its wording and (join, review) open/close; one of your
// own /f/… forms has a summary ticket, then Answers, Questions and Settings tabs.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { askConfirm } from "@/app/layout/confirm";
import { Card } from "@/app/layout/app-ui";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { cn } from "@/index";
import {
  Avatar, BackLink, Button, Chip, CopyButton, Disclosure, DoneNote, Field, FilterPills, GrowText, growField, Icon, Input, LineField, QueryGate, SaveBar,
  SearchField, Tab, TabList, TabPanel, TabPanels, Tabs, TextAnchor, TextButton, Toggle,
} from "@/ui";
import { AREAS } from "@/features/applications/schema";
import { QuestionsEditor } from "@/features/forms/FormEditor";
import { draftFromQuestions, questionsFromDraft } from "@/features/forms/form-draft";
import { untouched } from "@/features/forms/patch";
import { adminFormResponsesQuery, useDownloadFormCsv, useSaveAdminForm, useSetFormOpen, type AdminForm } from "@/features/forms/queries";
import { BUILT_IN_INFO, COPY_FIELDS, COPY_MAX, LONG_TEXT, isCopyForm, type BuiltIn, type CopyForm } from "@/features/form-copy/manifest";
import { adminFormCopyQuery, useSaveFormCopy } from "@/features/form-copy/queries";
import { adminFormsStateQuery, useSetMembershipFormOpen } from "@/features/forms-state/queries";
import { answerTitle, formatDate, FORM_TABS, matchesSearch, NO_NAME, type AnswerEntry, type FormTab } from "./format";
import { AnswerList, Empty, FormStatusChip, MutationError, Ticket } from "./kit";
import { errorMessage, formPath, meta, pad } from "./kit-shared";

/** Copies a site link, then says so (or shows the link to copy by hand). */
function CopyLink({ path }: { path: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2.5 max-sm:contents max-sm:[&>.ui-note]:col-span-full max-sm:[&>.ui-note]:text-right">
      <CopyButton value={() => new URL(path, window.location.origin).href} failed={`Couldn’t copy. The link is ${path}`}><Icon name="copy" className="size-4" />Copy link</CopyButton>
    </span>
  );
}

/** A public page's link with its Copy button: opens in a new tab, so the admin page stays put. On phones the button is always at the row's end and a long address wraps beside it. */
export function LinkRow({ href }: { href: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 wrap-anywhere max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-0">
      <TextAnchor href={href} newTab className="inline-flex min-h-11 items-center gap-1.5">{href}<Icon name="external-link" className="size-3.5 shrink-0" /></TextAnchor>
      <CopyLink path={href} />
    </div>
  );
}

/**
 * The one open/closed control for a form, and its closed message. Closing asks first. Each form has exactly one of
 * these, so nothing else on the page can reopen a form behind it.
 */
function OpenSwitch({ idPrefix, name, open, state = "open", savedMessage, hint, busy, error, onSet }: {
  idPrefix: string; name: string; open: boolean; /** What visitors meet while it is on: its schedule or its limit may still hold it. */ state?: string; savedMessage: string; hint: string; busy: boolean; error: React.ReactNode;
  /** `open` left out: only the words are saved, and the switch stays as it is stored (another admin may have moved it). */
  onSet: (open: boolean | undefined, message: string) => void;
}) {
  const [message, setMessage] = React.useState(savedMessage);
  React.useEffect(() => { setMessage(savedMessage); }, [savedMessage]);
  const toggle = async (next: boolean) => {
    if (!next && !(await askConfirm(`Close “${name}”? Visitors will see the closed message instead of the form.`, "Close form"))) return;
    onSet(next, message);
  };
  return (
    <>
      <Toggle label="Open for answers" checked={open} busy={busy} onCheckedChange={(on) => { void toggle(on); }}
        description={open ? `${STATUS_LINE[state] ?? STATUS_LINE.open} Switch off to close it.` : "Closed. Visitors see the closed message below."} />
      <div className={cn(pad, "flex flex-col gap-3 py-5")}>
        <Field id={`${idPrefix}-closed`} label="Closed message" hint={hint}>
          <LineField value={message} maxLength={1000} disabled={busy} onValue={setMessage} />
        </Field>
        {message !== savedMessage && (
          <div className="flex flex-wrap gap-2.5">
            <Button variant="outline" size="compact" busy={busy} onClick={() => onSet(undefined, message)}>Save closed message</Button>
            <Button variant="outline" size="compact" disabled={busy} onClick={() => setMessage(savedMessage)}>Undo</Button>
          </div>
        )}
        {error}
      </div>
    </>
  );
}

/** An edit page's way back to the list. */
export function BackToForms() {
  return <BackLink to="/admin/forms">Back to forms</BackLink>;
}

function NotFound() {
  return <Card id="form" title="Form not found"><Empty>There is no form with this address. It may have been renamed or removed.</Empty></Card>;
}

/** A form's state in a sentence, next to its chip. */
const STATUS_LINE: Record<string, string> = {
  open: "Visitors can fill it in now.", closed: "Visitors see your closed message.",
  scheduled: "Not open yet: visitors see when it opens.", ended: "Its closing time has passed: visitors see your closed message.",
  full: "It has all the answers its limit allows: visitors see your closed message.",
  always_on: "Always on; it can’t be closed.", no_page: "No public page yet.",
};

/** The edit page for a built-in form: where it lives, open/close (join and review), and its wording. */
export function BuiltInFormPanel({ kind }: { kind: BuiltIn }) {
  const info = BUILT_IN_INFO[kind];
  const states = useQuery(adminFormsStateQuery);
  const setOpen = useSetMembershipFormOpen();
  const state = states.data?.find((s) => s.kind === kind);
  const closable = kind === "application" || kind === "review";
  const status = closable ? (state?.open === false ? "closed" : "open") : kind === "newsletter" ? "no_page" : "always_on";
  return (
    <>
      <Ticket row label="Summary" stub={(
        <div className="flex flex-col gap-1.5">
          <p className="twc-eyebrow">Answers go to</p>
          <TextAnchor className="twc-hit w-fit font-display text-[22px]/[1.2] font-normal" href={info.answers[1]}>{info.answers[0]}</TextAnchor>
        </div>
      )}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <FormStatusChip status={status} />
          <p className="min-w-0 text-[15px] text-ink max-sm:flex-1">{STATUS_LINE[status]}</p>
        </div>
        {info.href
          ? <LinkRow href={info.href} />
          : <p className={meta}>{info.note}</p>}
      </Ticket>
      {closable && (
        <Card id="status" title="Open or closed" subtitle="When it’s closed, visitors see your closed message instead of the form.">
          <QueryGate query={states} what="the open/closed switch">
            {state
              ? <OpenSwitch idPrefix={`membership-${kind}`} name={info.title} open={state.open} savedMessage={state.message} busy={setOpen.isPending}
                  hint="Shown on the public page while it’s closed (up to 1,000 characters). Blank uses the default."
                  error={<MutationError mutation={setOpen} />} onSet={(open, message) => setOpen.mutate({ kind, ...(open === undefined ? {} : { open }), message })} />
              : <Empty>No switch found for this form.</Empty>}
          </QueryGate>
        </Card>
      )}
      {kind === "application" && <AreasCard />}
      {isCopyForm(kind)
        ? <WordingPanel form={kind} />
        : <Card id="wording" title="Wording"><Empty>This form has no public page yet, so there is no wording to edit.</Empty></Card>}
    </>
  );
}

/** The join form's areas: a link each, with the question that link shows. "All" lists them side by side. */
function AreasCard() {
  const [picked, setPicked] = React.useState("all");
  const copy = useQuery(adminFormCopyQuery("application"));
  const shown = AREAS.filter((a) => picked === "all" || a.id === picked);
  return (
    <Card id="areas" title="Areas" subtitle="One shared form. Plain /join asks people to choose an area first; each link below skips that step and asks about its own area. Applicants type their neighborhood.">
      <div className={cn(pad, "flex flex-col gap-3 py-4")}>
        <FilterPills label="Area" size="sm" value={picked} onChange={setPicked} options={[{ value: "all", label: "All" }, ...AREAS.map((a) => ({ value: a.id, label: a.name }))]} />
        <p className={meta}>{picked === "all" ? "Everything else on this form is shared by every area." : "What people see when they open this area’s link."}</p>
      </div>
      {shown.map((a) => (
        <section key={a.id} aria-labelledby={`area-${a.id}`} className={cn(pad, "flex flex-col gap-3 py-5")}>
          <h3 id={`area-${a.id}`} className="font-display text-[22px]/[1.2] text-ink">{a.name}</h3>
          <LinkRow href={a.href} />
          <p className="text-[15px] text-ink">{copy.data?.[a.connection] ?? a.connection}</p>
        </section>
      ))}
    </Card>
  );
}

/** Every editable text of a built-in form, grouped as on the page. Blank restores the original. */
function WordingPanel({ form }: { form: CopyForm }) {
  const current = useQuery(adminFormCopyQuery(form));
  const save = useSaveFormCopy();
  return (
    <Card id="wording" title="Wording" subtitle="Change what visitors read. Clear a box to restore the original. Consent statements, answer choices and notices stay as written.">
      <QueryGate query={current} what="the wording">
        {/* One draft per form: moving to another built-in form's page starts clean; a refetch of this form's wording does not. */}
        <WordingForm key={form} form={form} current={current.data ?? {}} save={save} />
      </QueryGate>
    </Card>
  );
}

export function WordingForm({ form, current, save }: { form: CopyForm; current: Record<string, string>; save: ReturnType<typeof useSaveFormCopy> }) {
  const fields = COPY_FIELDS[form];
  const saved = (text: string) => current[text] ?? text;
  // Only the boxes this admin has changed. Every other box shows the saved wording and follows a refetch, and Save
  // sends only these, so a colleague's save neither drops this draft nor is put back by it.
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  const draft = Object.fromEntries(fields.map((f) => [f.text, edits[f.text] ?? saved(f.text)]));
  const changes = Object.fromEntries(fields.filter((f) => draft[f.text] !== saved(f.text)).map((f) => [f.text, draft[f.text]]));
  const unsaved = Object.keys(changes).length;
  const edit = (text: string, value: string) => setEdits(({ [text]: _was, ...rest }) => (value === saved(text) ? rest : { ...rest, [text]: value }));
  // A box whose saved wording has caught up with its draft (a colleague saved the same words) is no longer a draft:
  // left in, it would hide a later change to that wording and then be saved over it.
  React.useEffect(() => {
    setEdits((now) => {
      const kept = Object.entries(now).filter(([text, value]) => value !== (current[text] ?? text));
      return kept.length === Object.keys(now).length ? now : Object.fromEntries(kept);
    });
  }, [current]);
  // Once stored, a box is no longer this admin's draft (typing done while the save was on its way stays one).
  const settle = (sent: Record<string, string>) => setEdits((now) => Object.fromEntries(Object.entries(now).filter(([text, value]) => sent[text] !== value)));
  const groups = [...new Set(fields.map((f) => f.group))];
  useUnsavedGuard(unsaved > 0, "this form’s wording");
  return (
    <form aria-label="Wording" className="flex flex-col" onSubmit={(e) => { e.preventDefault(); if (!save.isPending) save.mutate({ form, values: changes }, { onSuccess: () => settle(changes) }); }}>
      {groups.map((group, gi) => {
        const inGroup = fields.filter((f) => f.group === group);
        const changed = inGroup.filter((f) => draft[f.text].trim() && draft[f.text] !== f.text).length;
        const headingId = `wording-${form}-group-${gi}`;
        return (
          <Disclosure
            key={group} look="fold" open={gi === 0} className="border-b border-app-rule" summaryClassName="min-h-14 sm:px-7"
            label={group} headingId={headingId} headingClassName="text-base font-medium text-ink"
            aside={(
              <span className="ml-auto flex items-center gap-3">
                {changed > 0 && <Chip tone="pending">{changed} changed</Chip>}
                <span className={cn(meta, "max-sm:hidden")}>{inGroup.length} {inGroup.length === 1 ? "text" : "texts"}</span>
              </span>
            )}
          >
            <section aria-labelledby={headingId} className="flex flex-col gap-4 pb-6 sm:px-7">
              {inGroup.map((f) => {
                const id = `wording-${form}-field-${fields.indexOf(f)}`;
                const isChanged = !!draft[f.text].trim() && draft[f.text] !== f.text;
                const hint = [f.text.includes("{name}") ? "{name} becomes the member’s first name." : "", isChanged ? "Changed from the original." : ""].filter(Boolean).join(" ");
                const long = f.text.length > LONG_TEXT;
                // A changed box wears a sun rule, so your own words stand out from the originals.
                const changedRule = isChanged && "shadow-[inset_0_0_0_2px_var(--color-app-pending)]";
                return (
                  // The label is the original sentence: read it as a sentence, not as a small-caps field name.
                  <Field key={f.text} id={id} label={f.text} hint={hint || undefined} className="[&>label]:text-[13px] [&>label]:font-normal [&>label]:tracking-normal [&>label]:normal-case [&>label]:text-app-muted">
                    {long
                      ? <GrowText value={draft[f.text]} maxLength={COPY_MAX} placeholder={f.text} onText={(value) => edit(f.text, value)} className={cn(growField, "resize-y", changedRule)} />
                      : <LineField value={draft[f.text]} maxLength={COPY_MAX} placeholder={f.text} onValue={(value) => edit(f.text, value)} className={cn(changedRule)} />}
                  </Field>
                );
              })}
            </section>
          </Disclosure>
        );
      })}
      <SaveBar
        flush className="px-5 sm:px-7" state={save.isPending ? "saving" : save.isError ? "failed" : unsaved ? "dirty" : save.isSuccess ? "saved" : "rest"}
        error={save.isError && errorMessage(save.error)}
        status={save.isPending ? "Saving…" : unsaved ? `${unsaved} unsaved ${unsaved === 1 ? "change" : "changes"}` : save.isSuccess ? "Saved. The page now reads this way." : "No unsaved changes"}
      >
        {unsaved > 0 && <Button variant="outline" size="compact" disabled={save.isPending} onClick={() => setEdits({})}>Discard changes</Button>}
        <Button type="submit" size="compact" busy={save.isPending} disabled={!unsaved}>Save wording</Button>
      </SaveBar>
    </form>
  );
}

const TAB_LABEL: Record<FormTab, string> = { answers: "Answers", questions: "Questions", settings: "Settings" };

/** One of your own /f/… forms: Answers, Questions and Settings tabs. `tab` comes from the URL (`?tab=`). */
export function CustomFormPanel({ id, tab, onTab }: { id: string; tab: FormTab; onTab: (tab: FormTab) => void }) {
  const forms = useQuery(adminFormResponsesQuery);
  const form = forms.data?.find((f) => f.id === id);
  return (
    <QueryGate query={forms} what="this form">
      {/* One workspace per form: its drafts never follow the page to another form's address. */}
      {form ? <FormWorkspace key={form.id} form={form} tab={tab} onTab={onTab} /> : <NotFound />}
    </QueryGate>
  );
}

function FormWorkspace({ form: f, tab, onTab }: { form: AdminForm; tab: FormTab; onTab: (tab: FormTab) => void }) {
  const [current, setCurrent] = React.useState(tab);
  React.useEffect(() => { setCurrent(tab); }, [tab]);
  const select = (next: FormTab) => { setCurrent(next); onTab(next); };
  const status = f.state;
  // Every panel stays mounted (just hidden), so unsaved questions survive a look at the answers.
  const panel = (name: FormTab, children: React.ReactNode) => (
    <TabPanel value={name} keepMounted id={`form-panel-${name}`} className="flex flex-col gap-6">{children}</TabPanel>
  );
  return (
    <>
      <Ticket row label="Summary" stub={(
        <div className="flex items-baseline gap-2.5 max-sm:flex-wrap max-sm:gap-y-1 sm:flex-col sm:gap-1">
          <p className="font-display text-[44px]/[1] text-ink tabular-nums">{f.total}</p>
          <p className="twc-eyebrow">{f.total === 1 ? "answer" : "answers"}</p>
          {f.newest_at && <p className="twc-index ml-auto whitespace-nowrap max-[360px]:ml-0 max-[360px]:w-full sm:mt-1 sm:ml-0">newest {formatDate(f.newest_at)}</p>}
        </div>
      )}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:-mb-3 max-sm:gap-y-0">
          <FormStatusChip status={status} />
          <p className="min-w-0 text-[15px] text-ink max-sm:flex-1">{STATUS_LINE[status]}</p>
          <span aria-hidden className="basis-full sm:hidden" />
          <TextButton className="inline-flex min-h-11 items-center" onClick={() => select("settings")}>Change in Settings</TextButton>
        </div>
        <LinkRow href={formPath(f.slug)} />
      </Ticket>
      <Tabs value={current} onChange={select} className="contents">
        <TabList label="Form">
          {FORM_TABS.map((name) => <Tab key={name} value={name} id={`form-tab-${name}`}>{TAB_LABEL[name]}</Tab>)}
        </TabList>
        <TabPanels on={current}>
          {panel("answers", <AnswersCard form={f} />)}
          {panel("questions", <QuestionsSheet form={f} />)}
          {panel("settings", <SettingsCards form={f} />)}
        </TabPanels>
      </Tabs>
    </>
  );
}

const entryText = (e: AnswerEntry) => (Array.isArray(e.value) ? e.value.join(", ") : e.value).trim();

export function AnswersCard({ form: f }: { form: AdminForm }) {
  const csv = useDownloadFormCsv();
  const [query, setQuery] = React.useState("");
  const rows = f.responses.filter((r) => matchesSearch(query, r.entries.map(entryText)));
  const searchId = `answers-search-${f.id}`;
  if (f.total === 0) {
    return (
      <Card id="answers" title="Answers">
        <div className={cn(pad, "flex flex-col gap-2 py-8")}>
          <p className="font-display text-[26px]/[1.1] font-extrabold [font-stretch:75%] text-ink">No answers yet</p>
          <p className="max-w-[60ch] text-[15px] text-ink">
            {f.state === "open" ? "Share the link above. Each answer lands here the moment it’s sent." : "Nobody can answer it right now. Check Settings, then share the link above."}
          </p>
        </div>
      </Card>
    );
  }
  return (
    <Card id="answers" title="Answers" subtitle="Newest first. Open one to read it in full."
      action={(
        <Button variant="outline" size="compact" busy={csv.isPending} onClick={() => csv.mutate(f.id)}>
          <Icon name="download" className="size-4" />Download CSV
        </Button>
      )}>
      {/* A handful is quicker to scan than to search. */}
      {f.responses.length > 5 && (
        <div role="search" className={cn(pad, "py-4")}>
          <Field id={searchId} label="Search answers" className="max-w-120">
            {(control) => <SearchField {...control} value={query} onValue={setQuery} />}
          </Field>
        </div>
      )}
      {f.total > f.responses.length && <p className={cn(pad, meta, "py-3")}>Showing the newest {f.responses.length}. Download CSV for all {f.total}.</p>}
      {rows.length === 0
        ? <Empty>No answers match “{query}”.</Empty>
        : (
          <ul aria-label="Answers" className="divide-y divide-app-rule">
            {rows.map((r) => {
              const title = answerTitle(r.entries);
              const rest = r.entries.map(entryText).filter((text) => text && text !== title).join(" · ");
              return (
                <li key={r.id}>
                  <Disclosure look="row" summaryClassName="min-h-16 py-3 sm:px-7" label={(
                    <>
                      <Avatar tone="stone" name={title}>{title === NO_NAME ? "–" : undefined}</Avatar>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[15px] font-medium text-ink">{title}</span>
                        {rest && <span className="truncate text-[13px] text-app-muted group-open:hidden">{rest}</span>}
                      </span>
                      <span className="twc-index shrink-0 max-sm:hidden">{formatDate(r.created_at)}</span>
                    </>
                  )}>
                    <div className="pb-4 max-sm:*:px-0 sm:pr-4 sm:pl-18">
                      <p className="twc-index pb-2 sm:hidden">{formatDate(r.created_at)}</p>
                      <AnswerList entries={r.entries} />
                    </div>
                  </Disclosure>
                </li>
              );
            })}
          </ul>
        )}
      {csv.isError && <div className={cn(pad, "py-3")}><MutationError mutation={csv} /></div>}
    </Card>
  );
}

/** The Questions tab: the form on paper, every word edited in place (name, intro, questions, thank-you). */
/** The words the Questions sheet edits, and so the only fields its save sends. */
const SHEET_FIELDS = ["name", "intro", "thanks", "questions"] as const;

function QuestionsSheet({ form: f }: { form: AdminForm }) {
  const save = useSaveAdminForm();
  // The form the words on the sheet were written over. It follows every refetch while nothing is unsaved and stays
  // put while something is, so a save names the version its draft began from, never a newer one it hasn't seen.
  const [base, setBase] = React.useState(f);
  const [dirty, setDirty] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  React.useEffect(() => { if (!dirty) setBase(f); }, [f, dirty]);
  // Someone else's change to these same words has arrived under an unsaved draft: saving would undo it.
  const changed = dirty && !save.isPending && !untouched(base, f, SHEET_FIELDS);
  return (
    // A new version (a save here, or anyone's while the sheet was clean) starts the sheet again from what is stored.
    <QuestionsEditor key={base.version} idPrefix={`form-${f.id}`} busy={save.isPending} saved={saved}
      error={save.isError ? errorMessage(save.error) : null} changed={changed}
      initial={{ name: base.name, intro: base.intro, thanks: base.thanks, questions: draftFromQuestions(base.questions) }}
      onDirty={setDirty} onLoadLatest={() => { save.reset(); setBase(f); }}
      onSave={(draft) => save.mutate(
        { base, patch: { name: draft.name.trim(), intro: draft.intro, thanks: draft.thanks, questions: questionsFromDraft(draft.questions) } },
        { onSuccess: () => { save.reset(); setSaved(true); setDirty(false); } },
      )} />
  );
}

export function SettingsCards({ form: f }: { form: AdminForm }) {
  const setOpen = useSetFormOpen();
  const save = useSaveAdminForm();
  const [slug, setSlug] = React.useState(f.slug);
  const [onePer, setOnePer] = React.useState(f.one_per_email);
  const [confirm, setConfirm] = React.useState(f.confirm);
  // Each field follows its own stored value: another admin's change to one never takes back what is being changed in the others.
  React.useEffect(() => setSlug(f.slug), [f.slug]);
  React.useEffect(() => setOnePer(f.one_per_email), [f.one_per_email]);
  React.useEffect(() => setConfirm(f.confirm), [f.confirm]);
  const dirty = slug !== f.slug || onePer !== f.one_per_email || confirm !== f.confirm;
  const hasEmail = f.questions.some((q) => q.type === "email");
  const id = (field: string) => `form-${f.id}-${field}`;
  return (
    <>
      <Card id="status" title="Open or closed" subtitle="When it’s closed, visitors see your closed message instead of the questions.">
        <OpenSwitch idPrefix={`form-${f.id}`} name={f.name} open={f.open} state={f.state} savedMessage={f.closed_message} busy={setOpen.isPending}
          hint="Shown at the form’s link while it’s closed (up to 1,000 characters). Blank uses the default."
          error={<MutationError mutation={setOpen} />} onSet={(open, message) => setOpen.mutate({ id: f.id, ...(open === undefined ? {} : { open }), message })} />
      </Card>
      <Card id="details" title="Link" subtitle="Where the form lives, and who can answer. Its name is on the Questions tab.">
        <form aria-label="Link" className="flex flex-col divide-y divide-app-rule"
          onSubmit={(e) => { e.preventDefault(); if (!save.isPending) save.mutate({ base: f, patch: { slug: slug.trim(), one_per_email: onePer, confirm } }); }}>
          <div className={cn(pad, "py-5")}>
            <Field id={id("slug")} label="Web address" className="max-w-120"
              hint={`Link: /f/${slug || "…"}. Lowercase letters, numbers and hyphens.${slug !== f.slug ? ` The old link, /f/${f.slug}, will keep working.` : ""}`}>
              <Input required maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={slug} disabled={save.isPending} onChange={(e) => setSlug(e.currentTarget.value)} />
            </Field>
          </div>
          <Toggle label="One answer per email" checked={onePer} disabled={save.isPending} onCheckedChange={(on) => setOnePer(on)}
            description={hasEmail
              ? "A second answer from the same email address is turned away, with a note saying why."
              : "Add an email question on the Questions tab first: without one, nobody is turned away."} />
          <Toggle label="Email a confirmation" checked={confirm} disabled={save.isPending} onCheckedChange={(on) => setConfirm(on)}
            description={hasEmail
              ? "Whoever answers gets a short “we got your answers” email naming this form. Their answers are never in it."
              : "Add an email question on the Questions tab first: the confirmation goes to that address."} />
          <div className={cn(pad, "flex flex-wrap items-center gap-3 py-4 lg:justify-end")}>
            <MutationError mutation={save} />
            <DoneNote show={save.isSuccess && !dirty}>Saved.</DoneNote>
            <Button type="submit" size="compact" busy={save.isPending} disabled={!dirty}>Save link</Button>
          </div>
        </form>
      </Card>
      <ScheduleCard form={f} />
    </>
  );
}

/** ISO UTC ⇄ the browser's `datetime-local` value (the admin's own clock). */
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null);

/** When an open form takes answers, and how many. Only narrows the Open switch above; never opens a form. */
function ScheduleCard({ form: f }: { form: AdminForm }) {
  const save = useSaveAdminForm();
  const saved = { opens: toLocalInput(f.opens_at), closes: toLocalInput(f.closes_at), max: f.max_responses === null ? "" : String(f.max_responses) };
  const [draft, setDraft] = React.useState(saved);
  React.useEffect(() => setDraft((d) => ({ ...d, opens: saved.opens })), [saved.opens]);
  React.useEffect(() => setDraft((d) => ({ ...d, closes: saved.closes })), [saved.closes]);
  React.useEffect(() => setDraft((d) => ({ ...d, max: saved.max })), [saved.max]);
  const dirty = draft.opens !== saved.opens || draft.closes !== saved.closes || draft.max !== saved.max;
  const set = (key: keyof typeof draft) => (e: React.ChangeEvent<HTMLInputElement>) => { const value = e.currentTarget.value; setDraft((d) => ({ ...d, [key]: value })); };
  const id = (field: string) => `form-${f.id}-${field}`;
  return (
    <Card id="schedule" title="Schedule and limit" subtitle="Optional. While the form is open, these decide when it takes answers and how many. Leave blank for none.">
      <form aria-label="Schedule and limit" className="flex flex-col divide-y divide-app-rule"
        onSubmit={(e) => {
          e.preventDefault();
          if (save.isPending) return;
          save.mutate({ base: f, patch: { opens_at: fromLocalInput(draft.opens), closes_at: fromLocalInput(draft.closes), max_responses: draft.max ? Number(draft.max) : null } });
        }}>
        <div className={cn(pad, "grid gap-5 py-5 sm:grid-cols-2")}>
          <Field id={id("opens")} label="Opens" hint="Your computer’s time. Before this, visitors see when it opens.">
            <Input type="datetime-local" value={draft.opens} disabled={save.isPending} onChange={set("opens")} />
          </Field>
          <Field id={id("closes")} label="Closes" hint="Your computer’s time. After this, visitors see your closed message.">
            <Input type="datetime-local" value={draft.closes} min={draft.opens || undefined} disabled={save.isPending} onChange={set("closes")} />
          </Field>
          <Field id={id("max")} label="Answer limit" hint={`Stops taking answers at this many (it has ${f.total} now).`} className="sm:max-w-60">
            <Input type="number" inputMode="numeric" min={1} max={100000} step={1} value={draft.max} disabled={save.isPending} onChange={set("max")} />
          </Field>
        </div>
        <div className={cn(pad, "flex flex-wrap items-center gap-3 py-4 lg:justify-end")}>
          <MutationError mutation={save} />
          <DoneNote show={save.isSuccess && !dirty}>Saved.</DoneNote>
          {dirty && <Button variant="outline" size="compact" disabled={save.isPending} onClick={() => setDraft(saved)}>Undo</Button>}
          <Button type="submit" size="compact" busy={save.isPending} disabled={!dirty}>Save schedule</Button>
        </div>
      </form>
    </Card>
  );
}
