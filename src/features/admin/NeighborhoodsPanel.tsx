// /admin/neighborhoods: add one, and edit each one's name, colour, order, logo and whether it is active.
import * as React from "react";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { useQuery } from "@tanstack/react-query";
import { Card, Toggle } from "@/app/layout/app-ui";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { cn, constellationLogoSrcSet } from "@/index";
import { Button, Chip, DisclosureMark, Field, FileButton, FormAlert, Img, Input, QueryGate } from "@/ui";
import { CONSTELLATIONS } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { toneFor } from "@/features/neighborhoods/tone";
import { checkLogo } from "./format";
import { shrinkLogo } from "./mutations";
import { LogoNotSavedError, useCreateNeighborhood, useUpdateNeighborhood } from "./mutations";
import { adminNeighborhoodsQuery, type AdminNeighborhood } from "./queries";
import { MutationError } from "./kit";
import { errorMessage, meta, NO_CON, pad } from "./kit-shared";

const hoodStyle = (color: string) => ({ "--hood": color }) as React.CSSProperties;

/** A logo picker that checks type and size on pick, before anything is sent: the size of what is sent, once made smaller. */
function useLogoPick() {
  const [logo, setLogo] = React.useState<File>();
  const [error, setError] = React.useState<string | null>(null);
  const last = React.useRef<File>(undefined);
  const onFiles = ([file]: File[]) => {
    if (!file) return;
    last.current = file;
    setLogo(file);
    setError(null);
    void shrinkLogo(file).then((ready) => { if (ready) checkLogo(ready); }).catch((err: unknown) => { if (last.current === file) setError(errorMessage(err)); });
  };
  return { logo, error, onFiles, clearError: () => setError(null), reset: () => (setLogo(undefined), setError(null)) };
}

/** The library's file button; the hint names the allowed files, and a refused pick says why under it. */
function LogoPicker({ id, label, of, hint, pick }: { id: string; label: string; of?: string; hint: string; pick: ReturnType<typeof useLogoPick> }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <FileButton id={id} label={label} of={of} accept="image/png,image/webp" aria-describedby={`${id}-hint`} aria-invalid={pick.error ? true : undefined} onFiles={pick.onFiles} />
        <span id={`${id}-hint`} className="twc-hint">{hint}</span>
      </div>
      {pick.error
        ? <FormAlert>{pick.error}</FormAlert>
        : pick.logo && <p className="text-xs text-app-muted">Selected: {pick.logo.name}</p>}
    </div>
  );
}

const colorField = "h-13 cursor-pointer p-1.5";
/** A cream sub-panel inside a card: the add/edit forms. */
// Its edges on the rows' own inset (`pad`), so the panel lines up with the names and fields under it.
const subpanel = "m-3 flex flex-col gap-5 rounded-md bg-app-sunken p-5 sm:mx-7 sm:my-5";
/** On phones a neighborhood's head is all that shows until it is opened; its fields stay mounted, so closing it loses nothing. */
const foldBody = (open: boolean) => cn("flex flex-col gap-5", !open && "max-sm:hidden");

/** Phones only: opens and closes a neighborhood's fields. The whole head is its tap target. */
function FoldButton({ label, open, controls, onClick }: { label: string; open: boolean; controls: string; onClick: () => void }) {
  return (
    // eslint-disable-next-line no-restricted-syntax -- the neighborhood row's fold, its whole head
    <button type="button" aria-label={label} aria-expanded={open} aria-controls={controls} onClick={onClick}
      className="-mr-3 grid size-11 shrink-0 place-items-center rounded-full outline-none after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-accent sm:hidden">
      <DisclosureMark />
    </button>
  );
}

export function NeighborhoodsPanel() {
  const hoods = useQuery(adminNeighborhoodsQuery);
  const list = hoods.data ?? [];
  const nextOrder = list.reduce((max, h) => Math.max(max, h.sort_order), 0) + 1;
  // The forms with edits nobody saved, by slug ("" is the new one): one guard for the page, so leaving asks once.
  const [unsaved, setUnsaved] = React.useState<readonly string[]>([]);
  const mark = React.useCallback((form: string, on: boolean) => setUnsaved((all) => (on === all.includes(form) ? all : on ? [...all, form] : all.filter((f) => f !== form))), []);
  useUnsavedGuard(unsaved.length > 0, "the neighborhoods");
  return (
    <Card id="neighborhoods" title="Neighborhoods" subtitle="Names, colors and logos across the Collective’s five constellations">
      <QueryGate query={hoods} what="neighborhoods">
        <AddNeighborhood nextOrder={nextOrder} onUnsaved={mark} />
        {[...CONSTELLATIONS.map((c) => ({ id: c.id, name: c.name })), { id: NO_CON, name: "Not in a constellation" }].map((g) => {
          const rows = list.filter((h) => (conOf(h.name) ?? NO_CON) === g.id);
          return rows.length > 0 && (
            <section key={g.id} aria-labelledby={`hoods-${g.id}`} className="flex flex-col">
              <h3 id={`hoods-${g.id}`} className={cn(pad, "pt-5 font-display text-[22px]/[1.2] text-ink max-sm:px-0 max-sm:pb-2")}>{g.name}</h3>
              {rows.map((h) => <NeighborhoodRow key={h.slug} hood={h} onUnsaved={mark} />)}
            </section>
          );
        })}
      </QueryGate>
    </Card>
  );
}

type OnUnsaved = (form: string, on: boolean) => void;
/** Tells the panel whether a form holds edits nobody saved, and takes it back when the form goes. */
function useUnsavedForm(form: string, unsaved: boolean, onUnsaved: OnUnsaved) {
  React.useEffect(() => {
    onUnsaved(form, unsaved);
    return () => onUnsaved(form, false);
  }, [form, unsaved, onUnsaved]);
}

const NEW_COLOR = "#2f9dff";

export function AddNeighborhood({ nextOrder, onUnsaved }: { nextOrder: number; onUnsaved: OnUnsaved }) {
  const create = useCreateNeighborhood();
  const pick = useLogoPick();
  const [formKey, setFormKey] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const [typed, setTyped] = React.useState(false);
  useUnsavedForm("", typed || !!pick.logo, onUnsaved);
  const clear = () => { pick.reset(); setTyped(false); setFormKey((k) => k + 1); };

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (create.isPending) return;
    const f = new FormData(e.currentTarget);
    pick.clearError();
    create.mutate(
      {
        name: String(f.get("name") ?? ""), slug: String(f.get("slug") ?? "").trim(), color: String(f.get("color") ?? ""),
        sort_order: nextOrder, logo: pick.logo,
      },
      {
        onSuccess: clear,
        // The row exists; only its logo is missing. Clear the form so a resubmit can't hit "duplicate key".
        onError: (error) => { if (error instanceof LogoNotSavedError) clear(); },
      },
    );
  }

  const check = (e: React.FormEvent<HTMLFormElement>) => {
    const f = new FormData(e.currentTarget);
    setTyped(!!f.get("name") || !!f.get("slug") || f.get("color") !== NEW_COLOR);
  };

  return (
    <form key={formKey} onSubmit={submit} onChange={check} aria-label="Add a neighborhood" className={cn(subpanel, "max-sm:mx-0 max-sm:px-4", !open && "max-sm:py-2")}>
      <div className="relative flex items-center justify-between gap-3">
        <h3 className="font-display text-xl/[1.3] text-ink">Add a neighborhood</h3>
        <FoldButton label="Add a neighborhood" open={open} controls="hood-new" onClick={() => setOpen(!open)} />
      </div>
      <div id="hood-new" className={foldBody(open)}>
        <div className="grid gap-5 md:grid-cols-3">
          <Field id="hood-new-name" label="Name"><Input name="name" required maxLength={60} /></Field>
          <Field id="hood-new-slug" label="Slug" hint="Lowercase words joined by hyphens. Can’t be changed later.">
            <Input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="woodside" />
          </Field>
          <Field id="hood-new-color" label="Color"><Input type="color" name="color" defaultValue={NEW_COLOR} className={colorField} /></Field>
        </div>
        <LogoPicker id="hood-new-logo" label="Upload a logo" hint="Optional · PNG or WebP, up to 2 MB" pick={pick} />
        <MutationError mutation={create} />
        <div className="flex justify-end max-sm:justify-start">
          <Button type="submit" busy={create.isPending} busyLabel="Adding…">Add neighborhood <span aria-hidden className="twc-arrow">→</span></Button>
        </div>
      </div>
    </form>
  );
}

export function NeighborhoodRow({ hood, onUnsaved }: { hood: AdminNeighborhood; onUnsaved: OnUnsaved }) {
  const update = useUpdateNeighborhood();
  const pick = useLogoPick();
  const id = (field: string) => `hood-${hood.slug}-${field}`;
  const logoSrc = toneFor(hood.name, [hood])?.logoSrc;
  const form = React.useRef<HTMLFormElement>(null);
  // Saved, the form is drawn again from the new values, and focus with it: it goes to Save (MEM-1).
  const land = useFocusLanding();
  // Phones start with each one closed. Closed over edits nobody saved, the head says so.
  const [open, setOpen] = React.useState(false);
  // Her edits count only over the values they were typed over: when those change, the form starts again from the new ones.
  const saved = [hood.name, hood.color, hood.active, hood.sort_order, hood.logo_path].join("|");
  const [editedOver, setEditedOver] = React.useState<string | null>(null);
  const unsaved = editedOver === saved || !!pick.logo;
  useUnsavedForm(hood.slug, unsaved, onUnsaved);
  const check = (active?: boolean) => {
    const f = new FormData(form.current!);
    const edited = f.get("name") !== hood.name || f.get("color") !== hood.color.toLowerCase()
      || (active ?? f.get("active") === "on") !== hood.active || f.get("sort_order") !== String(hood.sort_order);
    setEditedOver(edited ? saved : null);
  };

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (update.isPending) return;
    const f = new FormData(e.currentTarget);
    pick.clearError();
    const [name, color, active, sort_order] = [String(f.get("name") ?? ""), String(f.get("color") ?? ""), f.get("active") === "on", Number(f.get("sort_order") ?? hood.sort_order)];
    update.mutate(
      {
        slug: hood.slug,
        ...(name !== hood.name ? { name } : {}), ...(color !== hood.color.toLowerCase() ? { color } : {}),
        ...(active !== hood.active ? { active } : {}), ...(sort_order !== hood.sort_order ? { sort_order } : {}),
        previousLogoPath: hood.logo_path, logo: pick.logo,
      },
      // Closed while it saved, a refusal opens it again: the reason is under its fields.
      { onSuccess: () => { pick.reset(); setEditedOver(null); land(() => form.current?.querySelector<HTMLElement>("button[type=submit]")); }, onError: () => setOpen(true) },
    );
  }

  return (
    // Keyed by the saved values so the uncontrolled defaults follow the refetched row; the mutation (and any
    // warning it returned) lives outside the key and survives.
    <form
      key={saved}
      ref={form}
      onSubmit={submit}
      onChange={() => check()}
      aria-label={`Edit ${hood.name}`} className={cn(pad, "flex flex-col gap-5 py-5 max-sm:border-t max-sm:border-app-rule max-sm:px-0", !open && "max-sm:py-2")}>
      <div className="relative flex items-center gap-x-3.5 gap-y-2 sm:flex-wrap">
        <span aria-hidden className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-full bg-(--hood)" style={hoodStyle(hood.color)}>
          <Img src={logoSrc} srcSet={logoSrc ? constellationLogoSrcSet(logoSrc) : undefined} sizes="22px" alt="" className="size-5.5 object-contain" />
        </span>
        {/* On phones the name sits over its order, so every head has one shape; the slug is in the fields. */}
        <div className="min-w-0 flex-1 sm:contents">
          <h4 className="min-w-0 font-display text-xl/[1.3] break-words text-ink">{hood.name}</h4>
          <span className="twc-index mr-auto"><span className="max-sm:hidden">{hood.slug} · </span>order {hood.sort_order}</span>
          {unsaved && !open && <p role="status" className={cn(meta, "sm:hidden")}>Not saved yet</p>}
        </div>
        <Chip tone={hood.active ? "ok" : "muted"}>{hood.active ? "Active" : "Inactive"}</Chip>
        <FoldButton label={`Edit ${hood.name}`} open={open} controls={id("fields")} onClick={() => setOpen(!open)} />
      </div>
      <div id={id("fields")} className={foldBody(open)}>
        <div className="grid grid-cols-2 gap-5 max-sm:gap-x-3 lg:grid-cols-4">
          <Field id={id("name")} label="Name" className="max-sm:col-span-2"><Input name="name" defaultValue={hood.name} required maxLength={60} /></Field>
          <Field id={id("slug")} label="Slug" hint="Fixed after creation." className="max-sm:col-span-2">
            <Input value={hood.slug} locked />
          </Field>
          <Field id={id("color")} label="Color"><Input type="color" name="color" defaultValue={hood.color} className={colorField} /></Field>
          <Field id={id("sort")} label="Sort order"><Input type="number" name="sort_order" step={1} defaultValue={hood.sort_order} required /></Field>
        </div>
        <div className="rounded-md shadow-[inset_0_0_0_1px_var(--color-app-line)]">
          <Toggle
            id={id("active")}
            name="active"
            defaultChecked={hood.active}
            onCheckedChange={check}
            label="Active"
            description="Inactive neighborhoods leave the pickers and filters; members who chose one keep it."
          />
        </div>
        <LogoPicker id={id("logo")} label="Upload a new logo" of={hood.name} hint="PNG or WebP, up to 2 MB" pick={pick} />
        <MutationError mutation={update} />
        {update.data?.warning && <p role="alert" className="text-sm text-app-muted">{update.data.warning}</p>}
        <div className="flex flex-wrap items-center justify-end gap-3 max-sm:justify-start">
          <p role="status" className={cn(meta, "empty:hidden")}>{update.isSuccess && !unsaved ? "Saved." : ""}</p>
          <Button type="submit" aria-label={`Save ${hood.name}`} busy={update.isPending} busyLabel="Saving…">Save changes</Button>
        </div>
      </div>
    </form>
  );
}
