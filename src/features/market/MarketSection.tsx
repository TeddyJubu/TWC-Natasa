// /account's "Your market" (Nataša's Lexicon spec §3 "My market", §8; task SYE-65): her listings to sell, swap or give
// away and her member-only offers, who reads the tab, and her tier's limit. In the Lexicon card's style: one Letter,
// a list on hairlines, one small form that adds or changes a listing. What others may read is the server's to decide.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { SelectControl } from "@/index";
import { InlineError, Letter } from "@/app/layout/app-ui";
import { fieldClass, primaryButton, secondaryButton } from "@/app/layout/app-classes";
import { LineField } from "@/app/layout/LineField";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { errorMessage } from "@/features/account/helpers";
import { lockedWording } from "@/features/membership/plans";
import { LockedWording } from "@/features/membership/LockedWording";
import { VISIBILITIES, VISIBILITY_LABELS, type Visibility } from "@/features/lexicon/prompts";
import { KIND_LABELS, MARKET_KINDS, MARKET_LIMITS, type MarketItemInput, type MarketItemView, type MarketKind } from "./market";
import { ownMarketQuery, useDeleteMarketItem, useSaveMarketItem, useSetMarketVisibility } from "./queries";
import { Empty } from "@/ui";

const seenBy = (v: Visibility) => (v === "everyone" ? "Everyone (members, for now)" : VISIBILITY_LABELS[v]);
const EMPTY: MarketItemInput = { kind: "sell", title: "", details: "", price: "", endsOn: "" };
const formOf = (i: MarketItemView): MarketItemInput => ({ id: i.id, kind: i.kind, title: i.title, details: i.details ?? "", price: i.price ?? "", endsOn: i.endsOn ?? "" });
const same = (a: MarketItemInput, b: MarketItemInput) =>
  a.kind === b.kind && a.title === b.title && (a.details ?? "") === (b.details ?? "") && (a.price ?? "") === (b.price ?? "") && (a.endsOn ?? "") === (b.endsOn ?? "");
const endLabel = (d: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

/** `locked`: before she is welcomed in, the card holds the page's locked slot and reads nothing. */
export function MarketSection({ userId, locked }: { userId: string; locked?: React.ReactNode }) {
  const own = useQuery({ ...ownMarketQuery(userId), enabled: !locked });
  const subtitle = "Things to sell, swap or give away, and offers just for members. It shows as My market on your profile.";
  if (locked) return <Letter id="market" title="Your market" subtitle={subtitle}>{locked}</Letter>;
  return (
    <Letter id="market" rule title="Your market" subtitle={subtitle}>
      {own.data ? <Market userId={userId} items={own.data.items} visibility={own.data.visibility} limit={own.data.limit} offers={own.data.offers} />
        : own.isError ? <InlineError message={errorMessage(own.error)} onRetry={() => own.refetch()} />
        : <p className="pt-5 text-sm text-app-muted">Loading your market…</p>}
    </Letter>
  );
}

function Market({ userId, items, visibility, limit, offers }: { userId: string; items: MarketItemView[]; visibility: Visibility; limit: number; offers: boolean }) {
  const setVisibility = useSetMarketVisibility(userId);
  const remove = useDeleteMarketItem(userId);
  const [editing, setEditing] = React.useState<MarketItemInput | null>(null);
  const visId = React.useId();
  // The button that opened the form goes away (Add) or is disabled (Change) while it is open, so focus goes into the
  // form and, when it closes, back to that button; a save that fills the last slot puts the limit line there instead.
  // The save's list can land a render after the form closes, so this runs again when the list fills, and only while
  // focus is lost; once she has moved on, it lets go.
  const returnTo = React.useRef<string | null>(null);
  const full = items.length >= limit;
  React.useEffect(() => {
    if (editing || !returnTo.current) return;
    const lost = !document.activeElement || document.activeElement === document.body;
    const target = document.querySelector<HTMLElement>(`[data-return="${CSS.escape(returnTo.current)}"]`);
    if (lost) target?.focus();
    else if (document.activeElement !== target) returnTo.current = null;
  }, [editing, full]);
  const edit = (key: string, start: MarketItemInput) => { returnTo.current = `${visId}-${key}`; setEditing(start); };
  if (limit === 0) {
    return (
      <div className="grid gap-1 pt-5 text-sm text-app-muted">
        <p><LockedWording text={lockedWording("member", "marketSell")} /></p>
        <p>Your listings stay saved but nobody sees them.</p>
      </div>
    );
  }
  async function drop(item: MarketItemView) {
    if (!(await askConfirm(`Remove “${item.title}” from your market?`, "Remove listing", true))) return;
    remove.reset();
    remove.mutate(item.id);
  }
  return (
    <div className="flex flex-col gap-5 pt-5">
      <div className="air-ask grid max-w-sm gap-1">
        <label htmlFor={visId} className="air-lbl">Who sees My market</label>
        <SelectControl id={visId} value={visibility} className={fieldClass} disabled={setVisibility.isPending}
          onValueChange={(v) => { setVisibility.reset(); setVisibility.mutate(v as Visibility); }}>
          {VISIBILITIES.map((v) => <option key={v} value={v}>{seenBy(v)}</option>)}
        </SelectControl>
        <p className="text-xs text-app-muted">
          {offers ? "Member offers are for members only, whoever sees the rest." : <LockedWording text={lockedWording("member", "marketOffers")} />}
        </p>
        {setVisibility.isError && <p role="alert" className="text-sm text-danger">{errorMessage(setVisibility.error)}</p>}
      </div>
      {items.length > 0 ? (
        <ul className="air-rows" aria-label="Your listings">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 flex-1 max-sm:basis-full">
                <p className="air-lbl">{KIND_LABELS[item.kind]}{item.price && ` · ${item.price}`}{item.expired && " · Ended"}</p>
                <p className="font-medium">{item.title}</p>
                {item.details && <p className="whitespace-pre-line text-sm text-app-muted">{item.details}</p>}
                {item.endsOn && <p className="text-xs text-app-muted">{item.expired ? "Ended" : "Until"} {endLabel(item.endsOn)}</p>}
              </div>
              <div className="flex gap-2">
                {(offers || item.kind !== "offer") && <button type="button" className={secondaryButton} data-return={`${visId}-${item.id}`} onClick={() => edit(String(item.id), formOf(item))} disabled={editing !== null}>Change</button>}
                <button type="button" className={secondaryButton} onClick={() => void drop(item)} disabled={remove.isPending || editing !== null}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      ) : !editing && <Empty icon={null}>Your market is empty. Add something to sell, swap or give away, or an offer for members.</Empty>}
      {remove.isError && <p role="alert" className="text-sm text-danger">{errorMessage(remove.error)}</p>}
      {editing ? <ItemForm userId={userId} start={editing} offers={offers} onDone={() => setEditing(null)} />
        : items.length < limit
          ? <div><button type="button" className={primaryButton} data-return={`${visId}-add`} onClick={() => edit("add", EMPTY)}>Add a listing</button></div>
          : <p className="text-sm text-app-muted" data-return={`${visId}-add`} tabIndex={-1}>You have {limit} listings, the most you can keep. Remove one to add another.</p>}
      <p className="text-xs text-app-muted">{items.length} of {limit} listings. No payments go through the site: members reach you through your profile.</p>
    </div>
  );
}

function ItemForm({ userId, start, offers, onDone }: { userId: string; start: MarketItemInput; offers: boolean; onDone: () => void }) {
  const save = useSaveMarketItem(userId);
  const [draft, setDraft] = React.useState(start);
  const ids = { kind: React.useId(), title: React.useId(), details: React.useId(), price: React.useId(), ends: React.useId() };
  const dirty = !same(draft, start);
  useUnsavedGuard(dirty, "your listing");
  const set = (patch: Partial<MarketItemInput>) => { save.reset(); setDraft((d) => ({ ...d, ...patch })); };
  React.useEffect(() => { document.getElementById(ids.kind)?.focus(); }, [ids.kind]);
  const setKind = (kind: MarketKind) => set({ kind, ...(kind !== "sell" && { price: "" }), ...(kind !== "offer" && { endsOn: "" }) });
  async function cancel() {
    if (dirty && !(await askConfirm("Discard your changes to this listing?", "Discard", true, "Keep editing"))) return;
    onDone();
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    save.mutate({ ...draft, endsOn: draft.endsOn || null }, { onSuccess: onDone });
  }
  return (
    <form onSubmit={submit} className="grid gap-4 border-t border-app-rule pt-4" aria-label={start.id === undefined ? "New listing" : "Change listing"}>
      <div className="air-ask grid max-w-sm gap-1">
        <label htmlFor={ids.kind} className="air-lbl">What it is</label>
        <SelectControl id={ids.kind} value={draft.kind} className={fieldClass} onValueChange={(v) => setKind(v as MarketKind)}>
          {MARKET_KINDS.filter((k) => offers || k !== "offer" || draft.kind === "offer").map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </SelectControl>
      </div>
      <div className="air-ask grid gap-1">
        <label htmlFor={ids.title} className="air-lbl">Title</label>
        <LineField id={ids.title} value={draft.title} maxLength={MARKET_LIMITS.title} required
          placeholder={draft.kind === "offer" ? "e.g. 15% off a first session" : "e.g. Vintage linen tablecloth"}
          onValue={(title) => set({ title })} />
      </div>
      <div className="air-ask grid gap-1">
        <label htmlFor={ids.details} className="air-lbl">Details (optional)</label>
        <textarea id={ids.details} className={fieldClass} rows={3} value={draft.details ?? ""} maxLength={MARKET_LIMITS.details}
          onChange={(e) => set({ details: e.target.value })} />
      </div>
      {draft.kind === "sell" && (
        <div className="air-ask grid max-w-xs gap-1">
          <label htmlFor={ids.price} className="air-lbl">Price (optional)</label>
          <input id={ids.price} className={fieldClass} value={draft.price ?? ""} maxLength={MARKET_LIMITS.price} placeholder="e.g. $40"
            onChange={(e) => set({ price: e.target.value })} />
        </div>
      )}
      {draft.kind === "offer" && (
        <div className="air-ask grid max-w-xs gap-1">
          <label htmlFor={ids.ends} className="air-lbl">Ends on (optional)</label>
          <input id={ids.ends} type="date" className={fieldClass} value={draft.endsOn ?? ""} onChange={(e) => set({ endsOn: e.target.value })} />
        </div>
      )}
      {save.isError && <p role="alert" className="text-sm text-danger">{errorMessage(save.error)}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButton} disabled={save.isPending || !draft.title.trim()}>{save.isPending ? "Saving…" : "Save listing"}</button>
        <button type="button" className={secondaryButton} onClick={() => void cancel()} disabled={save.isPending}>Cancel</button>
      </div>
    </form>
  );
}
