// /admin/automations: every email automation as a card that opens its builder, New automation (a dialog of ready-made
// ones to start from, recipes.ts; one press makes the draft and opens it), and each card's Duplicate and Delete. Rules
// and data live in ./queries and ./graph; this only renders.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "@/index";
import { askConfirm } from "@/app/layout/confirm";
import { ring } from "@/app/layout/app-classes";
import { Dialog, DialogPresence, Empty, FormAlert, Icon, IconButton, QueryGate, Spinner, useToast } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import { TRIGGERS } from "./graph";
import { RECIPES, nameFor, type Recipe } from "./recipes";
import { stopsFor } from "./words";
import { automationsQuery, useCreateAutomation, useDeleteAutomation, useDuplicateAutomation } from "./queries";
import type { AutomationSummary } from "./types";
import { CountLine, StatusChip } from "./StatusChip";

/** One automation as a card in a 1px ink frame; the whole card opens its builder, the copy and trash buttons sit above that link. */
function AutomationCard({ a, onDuplicate, onDelete, busy, working }: {
  a: AutomationSummary; onDuplicate: () => void; onDelete: () => void;
  /** A copy or a delete is on its way (from any card): the buttons wait. `working`: this card's, and which. */
  busy: boolean; working?: "duplicate" | "delete";
}) {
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
            <IconButton label={`Duplicate ${a.name}`} title="Duplicate" look="plain" busy={working === "duplicate"} aria-disabled={busy || undefined}
              onClick={busy ? undefined : onDuplicate} className="z-10">
              <Icon name="copy" className="size-4" />
            </IconButton>
            <IconButton label={`Delete ${a.name}`} title="Delete" look="plain" busy={working === "delete"} aria-disabled={busy || undefined}
              onClick={busy ? undefined : onDelete} className="z-10">
              <Icon name="trash" className="size-4" />
            </IconButton>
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

/** What a new automation may start from, a card each; `making`: the one being made. */
export function RecipeCards({ making, onStart }: { making: string | null; onStart: (recipe: Recipe) => void }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {RECIPES.map((r) => {
        const busy = making === r.id;
        return (
          <li key={r.id} className={cn("flex", r.id === "blank" && "sm:col-span-2")}>
            {/* eslint-disable-next-line no-restricted-syntax -- a ready-made automation: the whole card is the button */}
            <button type="button" aria-busy={busy || undefined} aria-disabled={making !== null || undefined} onClick={() => onStart(r)} className={cn("aut-recipe", r.id === "blank" && "aut-recipe--blank", ring)}>
              <span aria-hidden className="aut-mark aut-mark--recipe">{busy ? <Spinner /> : <Icon name={r.icon} className="size-5" />}</span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="font-display text-[20px]/[1.2] text-ink">{r.name}</span>
                <span className="text-[14px]/[1.45] text-app-muted">{r.about}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** What should it do? One press on an answer makes the draft, its emails written, and opens it. */
function NewAutomation({ taken, onClose }: { taken: readonly string[]; onClose: () => void }) {
  const create = useCreateAutomation();
  const navigate = useNavigate();
  const [chosen, setChosen] = React.useState<string | null>(null);
  const start = (recipe: Recipe) => {
    if (create.isPending) return;
    setChosen(recipe.id);
    create.mutate({ name: nameFor(recipe, taken), graph: recipe.graph }, {
      onSuccess: (id) => { onClose(); void navigate({ to: "/admin/automations/$automationId", params: { automationId: id } }); },
    });
  };
  return (
    <Dialog size="lg" onClose={onClose} busy={create.isPending} title="What should it do?" error={create.isError ? errorMessage(create.error) : undefined}
      description="Pick one to start from. You can change every word and every step, and nothing is sent until you switch it on.">
      <RecipeCards making={create.isPending ? chosen : null} onStart={start} />
    </Dialog>
  );
}

/** Every automation, newest change first, then New automation. `query` filters by name (the section page's search). */
export function AutomationsPanel({ query = "" }: { query?: string }) {
  const list = useQuery(automationsQuery);
  const remove = useDeleteAutomation();
  const duplicate = useDuplicateAutomation();
  const [adding, setAdding] = React.useState(false);
  const { toast, toastNode } = useToast();
  const tile = React.useRef<HTMLButtonElement>(null);
  const confirmDelete = async (a: AutomationSummary) => {
    if (!(await askConfirm(`Delete “${a.name}” for good?${stopsFor(a.active)} Its history goes with it.`, "Delete automation", true))) return;
    remove.mutate(a.id, { onSuccess: () => toast(`Deleted “${a.name}”.`, { done: true }) });
    tile.current?.focus();
  };
  const copy = (a: AutomationSummary) => {
    duplicate.mutate(a.id, { onSuccess: () => toast(`Made a copy of “${a.name}” as a draft.`, { done: true }) });
  };
  const all = list.data ?? [];
  const words = query.trim().toLowerCase();
  const shown = words ? all.filter((a) => a.name.toLowerCase().includes(words)) : all;
  const failed = remove.isError ? remove.error : duplicate.isError ? duplicate.error : null;
  const working = (a: AutomationSummary) =>
    remove.isPending && remove.variables === a.id ? "delete" as const : duplicate.isPending && duplicate.variables === a.id ? "duplicate" as const : undefined;
  // The first read's failure names "the automations"; a failed refresh keeps the list and says "the latest automations".
  return (
    <QueryGate query={list} what="automations" problem={list.data === undefined ? "We couldn’t load the automations right now." : undefined}>
    <section aria-label="Automations" className="flex flex-col gap-4">
      {all.length === 0 && (
        <Empty icon="workflow" title="No automations yet">
          <p className="max-w-[60ch]">An automation sends emails for you: a welcome when a member is approved, then a reminder a few days later if she has no photo. Press New automation to make your first one.</p>
        </Empty>
      )}
      {words && all.length > 0 && shown.length === 0 && <p className="text-[15px] text-app-muted">No automations match “{query}”.</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((a) => (
          <AutomationCard key={a.id} a={a} busy={remove.isPending || duplicate.isPending} working={working(a)} onDuplicate={() => copy(a)} onDelete={() => void confirmDelete(a)} />
        ))}
        {/* eslint-disable-next-line no-restricted-syntax -- the dashed New automation tile, a card of the grid */}
        <button ref={tile} type="button" aria-haspopup="dialog" onClick={() => setAdding(true)}
          className={cn("group flex min-h-40 text-ink max-sm:min-h-0", ring)}>
          <span className="flex flex-1 flex-col items-center justify-center gap-3 border-[1.5px] border-dashed border-ink p-5 transition-colors max-sm:flex-row max-sm:justify-start max-sm:gap-4 max-sm:py-4 duration-150 group-hover:bg-air-sky motion-reduce:transition-none">
            <span aria-hidden className="grid size-11 place-items-center rounded-full bg-ink text-app transition-transform duration-150 ease-snap group-hover:scale-105 motion-reduce:transition-none"><Icon name="plus" className="size-5" /></span>
            <span className="font-display text-[22px]/[1.2]">New automation</span>
          </span>
        </button>
      </div>
      {failed && <FormAlert>{errorMessage(failed)}</FormAlert>}
      <DialogPresence when={adding}>{() => <NewAutomation taken={all.map((a) => a.name)} onClose={() => setAdding(false)} />}</DialogPresence>
      {toastNode}
    </section>
    </QueryGate>
  );
}
