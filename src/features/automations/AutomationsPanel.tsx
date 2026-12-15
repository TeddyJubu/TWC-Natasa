// /admin/automations: every email automation as a card that opens its builder, a New automation panel (a name, then
// the builder), and each card's Duplicate and Delete. Rules and data live in ./queries and ./graph; this only renders.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "@/index";
import { askConfirm } from "@/app/layout/confirm";
import { fieldClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { EmptySlot, InlineError } from "@/app/layout/app-ui";
import { Icon } from "@/app/layout/icons";
import { errorMessage } from "@/features/account/helpers";
import { LIMITS, TRIGGERS } from "./graph";
import { automationsQuery, useCreateAutomation, useDeleteAutomation, useDuplicateAutomation } from "./queries";
import type { AutomationSummary } from "./types";
import { CountLine, StatusChip } from "./StatusChip";

const meta = "text-[13px]/[1.5] text-app-muted";

/** One automation as a card in a 1px ink frame; the whole card opens its builder, the copy and trash buttons sit above that link. */
function AutomationCard({ a, onDuplicate, onDelete, busy }: { a: AutomationSummary; onDuplicate: () => void; onDelete: () => void; busy: boolean }) {
  const headingId = `automation-card-${a.id}`;
  return (
    <article aria-labelledby={headingId}
      className="group relative flex flex-col bg-app shadow-[inset_0_0_0_1px_var(--color-ink)] transition-shadow duration-150 hover:shadow-[inset_0_0_0_1px_var(--color-ink),6px_6px_0_var(--color-ink)] has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-app-accent motion-reduce:transition-none">
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <h3 id={headingId} className="min-w-0 font-display text-[22px]/[1.2] break-words text-ink max-sm:text-balance">
            <Link to="/admin/automations/$automationId" params={{ automationId: a.id }} className="outline-none after:absolute after:inset-0 after:content-['']">{a.name}</Link>
          </h3>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 max-sm:w-full">
            <StatusChip status={a.status} />
            <button type="button" aria-label={`Duplicate ${a.name}`} title="Duplicate" disabled={busy} onClick={onDuplicate}
              className={cn("relative z-10 grid size-8 place-items-center max-sm:size-11 rounded-full text-app-muted transition-colors after:absolute after:-inset-x-[3px] after:-inset-y-1.5 after:content-[''] hover:bg-app-sunken hover:text-ink disabled:opacity-50", ring)}>
              <Icon name="copy" className="size-4" />
            </button>
            <button type="button" aria-label={`Delete ${a.name}`} title="Delete" disabled={busy} onClick={onDelete}
              className={cn("relative z-10 grid size-8 place-items-center max-sm:size-11 rounded-full text-app-muted transition-colors after:absolute after:-inset-x-[3px] after:-inset-y-1.5 after:content-[''] hover:bg-app-sunken hover:text-ink disabled:opacity-50", ring)}>
              <Icon name="trash" className="size-4" />
            </button>
          </div>
        </div>
        <p className="flex items-center gap-2 text-[15px] text-ink">
          <Icon name="zap" className="size-4 text-ink-muted" />
          <span><span className="sr-only">Starts when: </span>{a.trigger ? TRIGGERS[a.trigger].label : "No trigger yet"}</span>
        </p>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-ink px-5 py-4 text-[13px] text-app-muted sm:px-6">
        <span className="min-w-0 max-sm:text-pretty"><CountLine a={a} /></span>
        <Icon name="arrow-right" className="size-4 text-ink transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </div>
    </article>
  );
}

/** A name only; the automation is made as a draft with its trigger alone, then opens in the builder. */
function NewAutomationPanel({ onClose }: { onClose: () => void }) {
  const create = useCreateAutomation();
  const navigate = useNavigate();
  const [name, setName] = React.useState("");
  const first = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    first.current?.focus();
    first.current?.form?.scrollIntoView?.({ block: "nearest" }); // the whole panel, its buttons too, not only the field
  }, []);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    create.mutate(name.trim(), {
      onSuccess: (id) => { onClose(); void navigate({ to: "/admin/automations/$automationId", params: { automationId: id } }); },
    });
  };
  return (
    <form method="post" id="automations-new" aria-label="New automation" onSubmit={submit} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      className="flex flex-col gap-5 rounded-md bg-app p-5 shadow-[inset_0_0_0_1px_var(--color-app-line)] sm:p-7">
      <h3 className="font-display text-[26px]/[1.2] text-ink">New automation</h3>
      <div className="flex max-w-120 flex-col gap-1.5">
        <label htmlFor="automation-new-name" className="text-sm font-medium text-ink">Name</label>
        <input ref={first} id="automation-new-name" required maxLength={LIMITS.name} value={name} disabled={create.isPending} placeholder="Welcome new members"
          onChange={(e) => setName(e.currentTarget.value)} className={fieldClass} />
      </div>
      <p className={meta}>It starts as a draft with only its trigger. Nothing is sent until you draw its emails and switch it on.</p>
      {create.isError && <p role="alert" className="text-sm text-danger">{errorMessage(create.error)}</p>}
      <div className="flex flex-wrap gap-2.5">
        <button type="submit" className={primaryButton} disabled={create.isPending || !name.trim()}>Create automation</button>
        <button type="button" className={secondaryButton} disabled={create.isPending} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

/** Every automation, newest change first, then New automation. `query` filters by name (the section page's search). */
export function AutomationsPanel({ query = "" }: { query?: string }) {
  const list = useQuery(automationsQuery);
  const remove = useDeleteAutomation();
  const duplicate = useDuplicateAutomation();
  const [adding, setAdding] = React.useState(false);
  const [done, setDone] = React.useState("");
  const tile = React.useRef<HTMLButtonElement>(null);
  const close = () => { setAdding(false); tile.current?.focus(); };
  const confirmDelete = async (a: AutomationSummary) => {
    const runs = a.active === 0 ? "" : ` ${a.active === 1 ? "Its 1 active run stops" : `Its ${a.active} active runs stop`}, and emails not yet sent won’t go.`;
    if (!(await askConfirm(`Delete “${a.name}” for good?${runs} Its history goes with it.`, "Delete automation", true))) return;
    setDone("");
    remove.mutate(a.id, { onSuccess: () => setDone(`Deleted “${a.name}”.`) });
    tile.current?.focus();
  };
  const copy = (a: AutomationSummary) => {
    setDone("");
    duplicate.mutate(a.id, { onSuccess: () => setDone(`Made a copy of “${a.name}” as a draft.`) });
  };
  const all = list.data ?? [];
  const words = query.trim().toLowerCase();
  const shown = words ? all.filter((a) => a.name.toLowerCase().includes(words)) : all;
  const failed = remove.isError ? remove.error : duplicate.isError ? duplicate.error : null;
  if (list.data === undefined) {
    return list.isError
      ? <InlineError message="We couldn’t load the automations right now." onRetry={() => void list.refetch()} />
      : <p role="status" className="text-sm text-app-muted">Loading automations…</p>;
  }
  return (
    <section aria-label="Automations" className="flex flex-col gap-4">
      {list.isError && <InlineError message="We couldn’t load the latest automations right now." onRetry={() => void list.refetch()} />}
      {all.length === 0 && (
        <div className="aut-empty"><EmptySlot icon="workflow">
          <p className="font-display text-[22px]/[1.2] text-ink">No automations yet</p>
          <p className="max-w-[60ch] text-[15px] text-ink">An automation sends emails on its own: a welcome when a member is approved, a nudge a week later if she has no portrait. Start one with New automation.</p>
        </EmptySlot></div>
      )}
      {words && all.length > 0 && shown.length === 0 && <p className="text-[15px] text-app-muted">No automations match “{query}”.</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((a) => (
          <AutomationCard key={a.id} a={a} busy={remove.isPending || duplicate.isPending} onDuplicate={() => copy(a)} onDelete={() => void confirmDelete(a)} />
        ))}
        <button ref={tile} type="button" aria-expanded={adding} aria-controls="automations-new" onClick={() => (adding ? close() : setAdding(true))}
          className={cn("group flex min-h-40 text-ink max-sm:min-h-0", ring)}>
          <span className="flex flex-1 flex-col items-center justify-center gap-3 border-[1.5px] border-dashed border-ink p-5 transition-colors max-sm:flex-row max-sm:justify-start max-sm:gap-4 max-sm:py-4 duration-150 group-hover:bg-air-sky group-aria-expanded:bg-air-sky motion-reduce:transition-none">
            <span aria-hidden className="grid size-11 place-items-center rounded-full bg-ink text-app transition-transform duration-150 ease-snap group-hover:scale-105 motion-reduce:transition-none"><Icon name="plus" className="size-5" /></span>
            <span className="font-display text-[22px]/[1.2]">New automation</span>
          </span>
        </button>
      </div>
      {failed ? <p role="alert" className="text-sm text-danger">{errorMessage(failed)}</p> : done && <p role="status" className="text-sm text-app-muted">{done}</p>}
      {adding && <NewAutomationPanel onClose={close} />}
    </section>
  );
}
