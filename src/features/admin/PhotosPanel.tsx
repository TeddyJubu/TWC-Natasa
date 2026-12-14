// /admin/photos: an admin adds, replaces or removes members' portraits. Many at once: choose the files, say who each
// one is, save them together. Or one, from her own row. Every photo is shown as the directory card crops it before
// anything is sent, and only the admin says whose it is (a file's name may suggest one person, never the picture).
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxItemIndicator, ComboboxLabel, ComboboxList, ComboboxTrigger,
} from "@ui-sdk/react/combobox";
import { cn, initials } from "@/index";
import { fieldClass, linkClass, primaryButton, rowDanger, secondaryButton } from "@/app/layout/app-classes";
import { Card, Chip, InlineError } from "@/app/layout/app-ui";
import { askConfirm } from "@/app/layout/confirm";
import { Icon } from "@/app/layout/icons";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { errorMessage } from "@/features/account/helpers";
import { AVATAR_TYPES, prepareImage } from "@/features/members/mutations";
import { matchesSearch } from "./format";
import { hasPhoto, photoPeople, refreshPhotos, saveMemberPhoto, suggestPerson, useRemoveMemberPhoto, type Person } from "./member-photos";
import { AdminSearch, FilterSelect } from "./panels";
import { adminImportedMembersQuery, adminMembersQuery } from "./queries";
import { usePage } from "./use-page";

const meta = "text-[13px]/[1.5] text-app-muted";
const pad = "px-5 sm:px-7";

/**
 * One chosen file. `person` is whose it is, as the admin said; `row`, that it was chosen from her own row, where it is
 * shown. `file` is the shrunk one that will be sent, and `url` its preview; neither until it has been prepared.
 */
type Draft = { id: number; name: string; person: string | null; row: boolean; file?: File; url?: string; error?: string; saving?: boolean };
let nextId = 0;

function useDrafts() {
  const [drafts, setDrafts] = React.useState<Draft[]>([]);
  // Saving and preparing read the newest list between their awaits.
  const now = React.useRef<Draft[]>([]);
  const update = React.useCallback((change: (list: Draft[]) => Draft[]) => { now.current = change(now.current); setDrafts(now.current); }, []);
  const patch = React.useCallback((id: number, change: Partial<Draft>) => update((list) => list.map((d) => (d.id === id ? { ...d, ...change } : d))), [update]);
  const drop = React.useCallback((id: number) => update((list) => list.filter((d) => {
    if (d.id === id && d.url) URL.revokeObjectURL(d.url);
    return d.id !== id;
  })), [update]);
  // One at a time: fifty phone photos decoded together would exhaust a phone.
  const preparing = React.useRef(Promise.resolve());
  const add = React.useCallback((files: File[], person: string | null = null) => {
    const added = files.map((file) => ({ picked: file, draft: { id: ++nextId, name: file.name, person, row: person !== null } as Draft }));
    update((list) => {
      for (const d of list) if (person && d.person === person && d.row && d.url) URL.revokeObjectURL(d.url);
      // Chosen again from her row, it takes the place of the one there; one in the list above that named her asks again.
      const kept = person ? list.filter((d) => !(d.row && d.person === person)).map((d) => (d.person === person ? { ...d, person: null } : d)) : list;
      return [...kept, ...added.map((a) => a.draft)];
    });
    for (const { picked, draft } of added) {
      preparing.current = preparing.current.then(async () => {
        if (!now.current.some((d) => d.id === draft.id)) return;
        try {
          const file = await prepareImage(picked, "avatar");
          if (now.current.some((d) => d.id === draft.id)) patch(draft.id, { file, url: URL.createObjectURL(file) });
        } catch (error) {
          patch(draft.id, { error: errorMessage(error) });
        }
      });
    }
  }, [patch, update]);
  React.useEffect(() => () => { for (const d of now.current) if (d.url) URL.revokeObjectURL(d.url); now.current = []; }, []);
  return { drafts, now, add, patch, drop };
}

const photos = (n: number) => (n === 1 ? "1 photo" : `${n} photos`);

export function PhotosPanel() {
  const members = useQuery(adminMembersQuery);
  const imported = useQuery(adminImportedMembersQuery);
  const people = React.useMemo(() => photoPeople(members.data ?? [], imported.data ?? []), [members.data, imported.data]);
  const byKey = React.useMemo(() => new Map(people.map((p) => [p.key, p])), [people]);
  const { drafts, now, add, patch, drop } = useDrafts();
  const qc = useQueryClient();
  const [saving, setSaving] = React.useState(false);
  const [outcome, setOutcome] = React.useState("");
  const outcomeRef = React.useRef<HTMLParagraphElement>(null);
  useUnsavedGuard(drafts.length > 0, "the photos you chose");

  const queue = drafts.filter((d) => !d.row);
  const ready = queue.filter((d) => d.file && d.person && byKey.has(d.person));
  const unnamed = queue.filter((d) => d.file && !d.person).length;

  /** One after another, each on its own: one that fails stays, with its reason, and the rest go on. */
  async function save(ids: number[]) {
    setSaving(true);
    setOutcome("");
    const saved: string[] = [];
    let failed = 0;
    for (const id of ids) {
      const draft = now.current.find((d) => d.id === id);
      const person = draft?.person ? byKey.get(draft.person) : undefined;
      if (!draft?.file || !person) continue;
      patch(id, { saving: true, error: undefined });
      try {
        await saveMemberPhoto(person, draft.file);
        saved.push(person.name);
        drop(id);
      } catch (error) {
        failed += 1;
        patch(id, { saving: false, error: errorMessage(error) });
      }
    }
    await refreshPhotos(qc);
    setSaving(false);
    setOutcome([
      saved.length === 1 ? `Saved ${saved[0]}’s photo.` : saved.length ? `Saved ${photos(saved.length)}.` : "",
      failed ? `${photos(failed)} couldn’t be saved; the reason is beside ${failed === 1 ? "it" : "each"}.` : "",
    ].filter(Boolean).join(" "));
  }
  /** Saving the list: its button is gone once everything is saved, so the line that says so takes the focus. */
  const saveQueue = () => void save(ready.map((d) => d.id)).then(() => requestAnimationFrame(() => {
    if (document.activeElement === document.body) outcomeRef.current?.focus();
  }));

  if (members.isPending || imported.isPending) return <p className={meta}>Loading members…</p>;
  if (!members.data || !imported.data) {
    const broken = members.data ? imported : members;
    return <Card id="photos" title="Photos"><InlineError message="We couldn’t load members right now." onRetry={() => void broken.refetch()} /></Card>;
  }

  return (
    <>
      <Card id="photos" title="Add photos" subtitle="Choose as many as you like, then say who is in each one. Nothing is saved until you press Save.">
        <div className={cn(pad, "flex flex-col gap-2 py-4")}>
          <PickButton multiple label="Choose photos" disabled={saving} primary={!queue.length} onPick={(files) => { setOutcome(""); add(files); }} />
          <p className={meta}>JPG, PNG or WebP. Adding a photo never lists her in the directory: that stays her own setting.</p>
          <p ref={outcomeRef} role="status" tabIndex={-1} className="text-[15px] text-ink outline-none empty:hidden">{outcome}</p>
        </div>
        {queue.length > 0 && (
          <ul role="list" aria-label="Photos to save">
            {queue.map((d) => {
              const taken = new Set(drafts.filter((o) => o.id !== d.id && o.person).map((o) => o.person));
              const open = people.filter((p) => !taken.has(p.key));
              return (
                <li key={d.id} className={cn(pad, "flex flex-col gap-3 py-5 sm:flex-row sm:gap-5")}>
                  <Preview draft={d} person={d.person ? byKey.get(d.person) : undefined} />
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <p className={cn(meta, "break-all")}>{d.name}</p>
                    {(d.file || !d.error) && (
                      <WhoIsIt fileName={d.name} people={open} value={d.person} person={d.person ? byKey.get(d.person) : undefined}
                        suggestion={d.person ? undefined : suggestPerson(d.name, open)} disabled={d.saving} onChange={(person) => patch(d.id, { person, error: undefined })} />
                    )}
                    <Fate person={d.person ? byKey.get(d.person) : undefined} />
                    {d.error && <p role="alert" className="text-sm text-danger">{d.error}</p>}
                    <button type="button" disabled={d.saving} onClick={() => drop(d.id)} className={cn(linkClass, "inline-flex min-h-11 w-fit items-center disabled:opacity-50")}>
                      Leave out<span className="sr-only"> {d.name}</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {queue.length > 0 && (
          // Follows her down a long list once there is something to save; the floating Eve button keeps the right-hand corner.
          <div className={cn(pad, ready.length > 0 && "sticky bottom-0", "z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-app-rule bg-app py-3 max-sm:flex-col max-sm:items-start max-sm:pr-28")}>
            <button type="button" className={primaryButton} disabled={saving || ready.length === 0} onClick={saveQueue}>
              {saving ? "Saving…" : ready.length ? `Save ${photos(ready.length)}` : "Save photos"}
            </button>
            {unnamed > 0 && <p className={meta}>{unnamed === 1 ? "1 still needs a name" : `${unnamed} still need a name`}</p>}
          </div>
        )}
      </Card>
      <Everyone people={people} drafts={drafts} saving={saving} onPick={(person, file) => { setOutcome(""); add([file], person.key); }}
        onSave={(id) => save([id])} onDrop={drop} onRemoved={(person) => setOutcome(`Removed ${person.name}’s photo.`)} />
    </>
  );
}

/** A file input dressed as a button. `quiet` (one per row of a long list) draws it on phones as link words, still a 44px target. */
function PickButton({ label, of, multiple, primary, quiet, disabled, inputRef, onPick }: { inputRef?: React.Ref<HTMLInputElement>; label: string; of?: string; multiple?: boolean; primary?: boolean; quiet?: boolean; disabled?: boolean; onPick: (files: File[]) => void }) {
  return (
    <label className={cn(primary ? primaryButton : secondaryButton, quiet && "max-sm:px-0 max-sm:text-app-accent max-sm:underline max-sm:underline-offset-4 max-sm:border-transparent max-sm:hover:bg-transparent max-sm:hover:text-app-accent", "w-fit cursor-pointer has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-app-accent")}>
      <Icon name="image" className="size-3.75" />{label}{of && <span className="sr-only"> for {of}</span>}
      <input ref={inputRef} type="file" accept={AVATAR_TYPES.join(",")} multiple={multiple} disabled={disabled} className="sr-only" onChange={(e) => {
        const files = [...(e.currentTarget.files ?? [])];
        e.currentTarget.value = ""; // the same file can be chosen again
        if (files.length) onPick(files);
      }} />
    </label>
  );
}

/** A portrait as her directory card crops it, 4:5. */
function Portrait({ src, name, className }: { src?: string; name: string; className?: string }) {
  return (
    <span className={cn("grid aspect-4/5 shrink-0 place-items-center overflow-hidden bg-app-sunken text-app-muted", className)}>
      {src ? <img src={src} alt="" loading="lazy" className="size-full object-cover" /> : <span aria-hidden>{initials(name)}</span>}
    </span>
  );
}

/** The photo to be saved, beside the one it would replace. */
function Preview({ draft, person }: { draft: Draft; person?: Person }) {
  return (
    <div className="flex shrink-0 gap-3">
      <figure className="flex flex-col gap-1">
        {draft.url
          ? <Portrait src={draft.url} name="" className="w-28" />
          : <span className={cn("grid aspect-4/5 w-28 place-items-center bg-app-sunken px-2 text-center", meta)}>{draft.error ? "No preview" : "Preparing…"}</span>}
        {person?.photo && <figcaption className={meta}>New</figcaption>}
      </figure>
      {person?.photo && (
        <figure className="flex flex-col gap-1">
          <Portrait src={person.photo} name={person.name} className="w-28 opacity-60" />
          <figcaption className={meta}>Now</figcaption>
        </figure>
      )}
    </div>
  );
}

/** What saving will do beyond adding it. */
function Fate({ person }: { person?: Person }) {
  if (!person) return null;
  const says = [
    person.photo ? "Replaces the photo she has now." : person.waiting.length ? "Used instead of the photo waiting for her." : "",
    person.waits ? "She hasn’t signed up yet: only admins see it until she signs up with her email, and then it is on her profile." : "",
  ].filter(Boolean);
  return says.length ? <p className={meta}>{says.join(" ")}</p> : null;
}

/** Whose photo it is: typed or picked from everyone not already named, or the file name's suggestion, taken only when she says yes. */
function WhoIsIt({ fileName, people, value, person, suggestion, disabled, onChange }: {
  fileName: string; people: Person[]; value: string | null; person?: Person; suggestion?: Person; disabled?: boolean; onChange: (key: string | null) => void;
}) {
  const byKey = new Map(people.map((p) => [p.key, p]));
  return (
    <Combobox
      value={value} disabled={disabled} autoHighlight onValueChange={(next) => onChange(next)}
      itemToLabel={(key) => byKey.get(String(key))?.name ?? person?.name ?? ""}
      filter={(item, query) => { const p = byKey.get(String(item.value)); return !!p && matchesSearch(query, [p.name, p.email]); }}
    >
      <div className="flex max-w-100 flex-col gap-1.5">
        <ComboboxLabel className="text-sm font-medium text-ink">Who is this?<span className="sr-only"> ({fileName})</span></ComboboxLabel>
        <div className="relative">
          <ComboboxInput placeholder="Type her name" autoComplete="off" className={cn(fieldClass, "w-full scroll-mb-28 pr-12")} />
          <ComboboxTrigger aria-label="Show members" className="absolute inset-y-0 right-0 grid w-11 cursor-pointer place-items-center disabled:opacity-50"><Icon name="chevron-down" className="size-3.5" /></ComboboxTrigger>
        </div>
        {suggestion && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className={meta}>From the file’s name: {suggestion.name}?</p>
            <button type="button" disabled={disabled} className={secondaryButton} onClick={() => onChange(suggestion.key)}>Yes, {suggestion.name}</button>
          </div>
        )}
      </div>
      <ComboboxContent sideOffset={4} className="z-50 max-h-[min(20rem,var(--available-height))] w-(--anchor-width) overflow-y-auto bg-canvas p-1 text-ink">
        <ComboboxEmpty className={cn(meta, "px-3 py-2.5 empty:p-0")}>No member by that name.</ComboboxEmpty>
        <ComboboxList>
          {people.map((p) => (
            <ComboboxItem key={p.key} value={p.key} label={p.name} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-[15px] outline-none data-highlighted:bg-ink/10 data-selected:font-semibold">
              <span className="min-w-0">
                {p.name}
                <span className={cn("block truncate font-normal", meta)}>{[p.email, p.waits && "not signed up yet", hasPhoto(p) && "has a photo"].filter(Boolean).join(" · ")}</span>
              </span>
              <ComboboxItemIndicator className="shrink-0"><Icon name="check" className="size-4" /></ComboboxItemIndicator>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

const SHOWN = [{ value: "", label: "Everyone" }, { value: "without", label: "No photo yet" }, { value: "with", label: "Has a photo" }];

/** Everyone and the photo she has: add, replace or remove one from her own row. */
function Everyone({ people, drafts, saving, onPick, onSave, onDrop, onRemoved }: {
  people: Person[]; drafts: Draft[]; saving: boolean; onPick: (person: Person, file: File) => void; onSave: (id: number) => Promise<void>; onDrop: (id: number) => void; onRemoved: (person: Person) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [shown, setShown] = React.useState("");
  const list = people.filter((p) => (!shown || (shown === "with") === hasPhoto(p)) && matchesSearch(query, [p.name, p.email]));
  const page = usePage(list);
  return (
    <Card id="photos-everyone" title="Everyone’s photo" subtitle={`${people.filter(hasPhoto).length} of ${people.length} have one`}>
      <div className={cn(pad, "flex flex-wrap items-start gap-4 py-4 max-sm:*:grow")}>
        <div className="min-w-60 flex-1"><AdminSearch value={query} onChange={setQuery} label="Find someone" hint="Name or email" /></div>
        <FilterSelect id="photos-shown" label="Photo" value={shown} options={SHOWN} onChange={setShown} />
      </div>
      {list.length === 0 ? <p className={cn(pad, meta, "py-5")}>No one matches.</p> : (
        <ul role="list" aria-label="Members and their photos">
          {page.rows.map((p) => <PersonRow key={p.key} person={p} draft={drafts.find((d) => d.row && d.person === p.key)} saving={saving} onPick={onPick} onSave={onSave} onDrop={onDrop} onRemoved={onRemoved} />)}
        </ul>
      )}
      {page.more}
    </Card>
  );
}

function PersonRow({ person, draft, saving, onPick, onSave, onDrop, onRemoved }: {
  person: Person; draft?: Draft; saving: boolean; onPick: (person: Person, file: File) => void; onSave: (id: number) => Promise<void>; onDrop: (id: number) => void; onRemoved: (person: Person) => void;
}) {
  const picker = React.useRef<HTMLInputElement>(null);
  // Save photo, Cancel and Remove go once pressed: her row's own button takes the focus they leave behind.
  const backToRow = () => requestAnimationFrame(() => { if (document.activeElement === document.body) picker.current?.focus(); });
  const remove = useRemoveMemberPhoto();
  const takeAway = (question: string, of: Person["of"]) => void askConfirm(question, "Remove photo", true)
    .then((yes) => { if (yes) remove.mutate(of, { onSuccess: () => { onRemoved(person); backToRow(); } }); });
  const askWaiting = `Remove the photo waiting for ${person.name}? It is deleted, and never reaches her profile.`;
  const ask = person.waits ? askWaiting : `Remove ${person.name}’s photo? It is deleted, and her initials show instead. Nothing else on her profile changes.`;
  return (
    <li className={cn(pad, "flex flex-col gap-4 py-4 max-sm:py-2.5")}>
      <div className="flex items-center gap-4">
        <Portrait src={person.photo} name={person.name} className="w-14" />
        <div className="flex min-w-0 flex-1 flex-col gap-2 max-sm:gap-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="text-base font-medium text-ink">{person.name}</h3>
            {person.waits ? <Chip>Not signed up yet</Chip> : person.status === "approved" ? null : <Chip tone={person.status === "declined" ? "no" : "pending"}>{person.status}</Chip>}
          </div>
          <p className={cn(meta, "break-all")}>{person.email}</p>
          <div className="flex flex-wrap gap-2 max-sm:gap-x-6">
            <PickButton quiet label={person.photo ? "Replace" : "Add photo"} of={person.name} inputRef={picker} disabled={saving} onPick={([file]) => onPick(person, file!)} />
            {person.photo && (
              <button type="button" className={rowDanger} disabled={remove.isPending || saving} aria-label={`Remove ${person.name}’s photo`}
                onClick={() => takeAway(ask, person.of)}>
                Remove
              </button>
            )}
          </div>
          {remove.isError && <p role="alert" className="text-sm text-danger">{errorMessage(remove.error)}</p>}
        </div>
      </div>
      {person.waiting.map((w) => (
        <div key={w.of.imported} role="group" aria-label={`Photo waiting for ${person.name}`} className="flex items-center gap-4 bg-app-sunken p-4">
          <Portrait src={w.url} name={person.name} className="w-14" />
          <div className="flex min-w-0 flex-col gap-2">
            <p className={meta}>Added before she had an account. It goes on her profile when she confirms her email and signs in, unless she has a photo by then.</p>
            <button type="button" className={cn(rowDanger, "w-fit")} disabled={remove.isPending || saving} aria-label={`Remove the photo waiting for ${person.name}`} onClick={() => takeAway(askWaiting, w.of)}>Remove</button>
          </div>
        </div>
      ))}
      {draft && (
        <div role="group" aria-label={`New photo for ${person.name}`} className="flex flex-col gap-3 bg-app-sunken p-4 sm:flex-row sm:gap-5">
          <Preview draft={draft} person={person} />
          <div className="flex min-w-0 flex-col gap-2">
            <p className={cn(meta, "break-all")}>{draft.name}</p>
            <Fate person={person} />
            {draft.error && <p role="alert" className="text-sm text-danger">{draft.error}</p>}
            <div className="flex flex-wrap gap-2">
              {(draft.file || !draft.error) && <button type="button" className={primaryButton} disabled={!draft.file || saving} onClick={() => void onSave(draft.id).then(backToRow)}>{draft.saving ? "Saving…" : "Save photo"}</button>}
              <button type="button" className={secondaryButton} disabled={draft.saving} onClick={() => { onDrop(draft.id); backToRow(); }}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
