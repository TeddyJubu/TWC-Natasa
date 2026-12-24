// /account's "Your market" (Nataša's Lexicon spec §3 "My market", §8; task SYE-65): her listings to sell, swap or give
// away and her member-only offers, who reads the tab, and her tier's limit. In the Lexicon card's style: one Letter,
// a list on hairlines, one small form that adds or changes a listing. What others may read is the server's to decide.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { newAttempt } from "@/app/api";
import { askConfirm } from "@/app/layout/confirm";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { errorMessage } from "@/features/account/helpers";
import { lockedWording, tierHas } from "@/features/membership/plans";
import { LockedWording } from "@/features/membership/LockedWording";
import { VISIBILITIES, VISIBILITY_LABELS, type Tier, type Visibility } from "@/features/lexicon/prompts";
import { KIND_LABELS, MARKET_KINDS, MARKET_LIMITS, type MarketItemInput, type MarketItemView, type MarketKind } from "./market";
import { ownMarketQuery, useDeleteMarketItem, useSaveMarketItem, useSetMarketVisibility } from "./queries";
import { Button, Field, FormAlert, Input, LineField, QueryGate, Section, Select, Textarea } from "@/ui";

const seenBy = (v: Visibility) => (v === "everyone" ? "Everyone (members, for now)" : VISIBILITY_LABELS[v]);
const EMPTY: MarketItemInput = { kind: "sell", title: "", details: "", price: "", endsOn: "" };
const formOf = (i: MarketItemView): MarketItemInput => ({ id: i.id, kind: i.kind, title: i.title, details: i.details ?? "", price: i.price ?? "", endsOn: i.endsOn ?? "" });
const same = (a: MarketItemInput, b: MarketItemInput) =>
  a.kind === b.kind && a.title === b.title && (a.details ?? "") === (b.details ?? "") && (a.price ?? "") === (b.price ?? "") && (a.endsOn ?? "") === (b.endsOn ?? "");
const endLabel = (d: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

/** `locked`: before she is welcomed in, the card holds the page's locked slot and reads nothing. `adminOnly`: an admin with no membership, whose listings only she sees. `adminTier`: the tier of an admin who is a member: the server lets an admin keep any listing, while what others see of it is her tier's (marketTab, market.server.ts). */
export function MarketSection({ userId, adminOnly = false, adminTier, locked }: { userId: string; adminOnly?: boolean; adminTier?: Tier; locked?: React.ReactNode }) {
  // Only ever turns the read off, so the workbench's reads (off) stay off.
  const own = useQuery({ ...ownMarketQuery(userId), ...(locked ? { enabled: false } : {}) });
  // Her own tier shows no market on her profile, so there is nobody to choose for and she is told so before she adds one.
  const unshown = adminTier !== undefined && !tierHas(adminTier, "marketSell");
  const subtitle = unshown ? "Things to sell, swap or give away, and offers. Your profile is on the Guest tier, which shows no market, so only you see them."
    : adminOnly ? "Things to sell, swap or give away, and offers. This account isn’t in the directory, so only you see them."
    : "Things to sell, swap or give away, and offers just for members. It shows as My market on your profile.";
  if (locked) return <Section id="market" look="card" icon="tag" title="Your market" subtitle={subtitle}>{locked}</Section>;
  return (
    <Section id="market" look="card" icon="tag" eyebrow={own.data && own.data.limit > 0 ? `${own.data.items.length} of ${own.data.limit} listings` : "Sell, swap, give"} title="Your market" subtitle={subtitle}>
      <div className="me-fill">
        <QueryGate query={own} what="your market" problem={own.isError ? errorMessage(own.error) : undefined}>
          {(m) => <Market userId={userId} items={m.items} visibility={m.visibility} limit={m.limit} offers={m.offers} onlyHers={adminOnly || unshown} adminTier={adminTier} />}
        </QueryGate>
      </div>
    </Section>
  );
}

function Market({ userId, items, visibility, limit, offers, onlyHers, adminTier }: { userId: string; items: MarketItemView[]; visibility: Visibility; limit: number; offers: boolean; onlyHers: boolean; adminTier?: Tier }) {
  const setVisibility = useSetMarketVisibility(userId);
  const remove = useDeleteMarketItem(userId);
  const [editing, setEditing] = React.useState<MarketItemInput | null>(null);
  const visId = React.useId();
  // A removed listing takes its button with it: focus goes to Add a listing.
  const land = useFocusLanding();
  // An admin is never sold a tier; on one without offers she reads where hers go before she saves one.
  const offerNote = adminTier && !onlyHers && !tierHas(adminTier, "marketOffers") ? "Only you see your member offers: a Member profile shows everything else." : undefined;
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
      <div className="grid gap-1 text-sm text-app-muted">
        {adminTier ? <p>The Guest tier has no market.</p> : <p><LockedWording text={lockedWording("member", "marketSell")} /></p>}
        <p>Your listings stay saved but nobody sees them.</p>
      </div>
    );
  }
  async function drop(item: MarketItemView) {
    if (!(await askConfirm(`Remove “${item.title}” from your market?`, "Remove listing", true))) return;
    remove.reset();
    land(() => document.querySelector<HTMLElement>(`[data-return="${CSS.escape(`${visId}-add`)}"]`));
    remove.mutate(item.id);
  }
  return (
    <div className="me-fill flex flex-col gap-4">
      {!onlyHers && <Field id={visId} label="Who sees My market" className="max-w-sm"
        hint={offerNote ?? (offers ? "Member offers are for members only, whoever sees the rest." : <LockedWording text={lockedWording("member", "marketOffers")} />)}>
        <Select compact value={visibility} disabled={setVisibility.isPending}
          onValueChange={(v) => { setVisibility.reset(); setVisibility.mutate(v as Visibility); }}>
          {VISIBILITIES.map((v) => <option key={v} value={v}>{seenBy(v)}</option>)}
        </Select>
      </Field>}
      {setVisibility.isError && <FormAlert>{errorMessage(setVisibility.error)}</FormAlert>}
      {items.length > 0 ? (
        <ul className="air-rows" aria-label="Your listings">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 flex-[1_1_14rem] [overflow-wrap:anywhere]">
                <p className="air-lbl">{KIND_LABELS[item.kind]}{item.price && ` · ${item.price}`}{item.expired && " · Ended"}</p>
                <p className="twc-words font-medium">{item.title}</p>
                {item.details && <p className="whitespace-pre-line text-sm text-app-muted">{item.details}</p>}
                {item.endsOn && <p className="text-xs text-app-muted">{item.expired ? "Ended" : "Until"} {endLabel(item.endsOn)}</p>}
              </div>
              <div className="flex gap-2">
                {(offers || item.kind !== "offer") && (
                  <Button variant="outline" size="compact" data-return={`${visId}-${item.id}`} onClick={() => edit(String(item.id), formOf(item))} disabled={editing !== null}>Change</Button>
                )}
                <Button variant="outline" size="compact" onClick={() => void drop(item)} busy={remove.isPending && remove.variables === item.id} busyLabel="Removing…"
                  disabled={(remove.isPending && remove.variables !== item.id) || editing !== null}>Remove</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : !editing && <p className="me-quiet">{onlyHers ? "No listings yet." : "Your market is empty. Add something to sell, swap or give away, or an offer for members."}</p>}
      {remove.isError && <FormAlert>{errorMessage(remove.error)}</FormAlert>}
      {!onlyHers && !editing && <p className="me-end">No payments go through the site: members reach you through your profile.</p>}
      {editing ? <ItemForm userId={userId} start={editing} offers={offers} offerNote={offerNote} onDone={() => setEditing(null)} />
        : items.length < limit
          ? <div><Button size="compact" data-return={`${visId}-add`} onClick={() => edit("add", EMPTY)}>Add a listing</Button></div>
          : <p className="text-sm text-app-muted" data-return={`${visId}-add`} tabIndex={-1}>You have {limit} listings, the most you can keep. Remove one to add another.</p>}

    </div>
  );
}

function ItemForm({ userId, start, offers, offerNote, onDone }: { userId: string; start: MarketItemInput; offers: boolean; offerNote?: string; onDone: () => void }) {
  const save = useSaveMarketItem(userId);
  const [draft, setDraft] = React.useState(start);
  const [attempt] = React.useState(newAttempt);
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
    save.mutate({ ...draft, ...(draft.id === undefined && { attempt }), endsOn: draft.endsOn || null }, { onSuccess: onDone });
  }
  return (
    <form onSubmit={submit} className="grid gap-4 border-t border-app-rule pt-4" aria-label={start.id === undefined ? "New listing" : "Change listing"}>
      <Field id={ids.kind} label="What it is" className="max-w-sm" hint={draft.kind === "offer" ? offerNote : undefined}>
        <Select compact value={draft.kind} onValueChange={(v) => setKind(v as MarketKind)}>
          {MARKET_KINDS.filter((k) => offers || k !== "offer" || draft.kind === "offer").map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </Select>
      </Field>
      {/* Required on the field itself: the page draws no asterisk after its name, as before */}
      <Field id={ids.title} label="Title">
        <LineField value={draft.title} maxLength={MARKET_LIMITS.title} required
          placeholder={draft.kind === "offer" ? "e.g. 15% off a first session" : "e.g. Vintage linen tablecloth"}
          onValue={(title) => set({ title })} />
      </Field>
      <Field id={ids.details} label="Details" optional>
        <Textarea rows={3} value={draft.details ?? ""} maxLength={MARKET_LIMITS.details} onChange={(e) => set({ details: e.target.value })} />
      </Field>
      {draft.kind === "sell" && (
        <Field id={ids.price} label="Price" optional className="max-w-xs">
          <Input compact value={draft.price ?? ""} maxLength={MARKET_LIMITS.price} placeholder="e.g. $40" onChange={(e) => set({ price: e.target.value })} />
        </Field>
      )}
      {draft.kind === "offer" && (
        <Field id={ids.ends} label="Ends on" optional className="max-w-xs">
          <Input compact type="date" value={draft.endsOn ?? ""} onChange={(e) => set({ endsOn: e.target.value })} />
        </Field>
      )}
      {save.isError && <FormAlert>{errorMessage(save.error)}</FormAlert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="compact" disabled={!draft.title.trim()} busy={save.isPending} busyLabel="Saving…">Save listing</Button>
        <Button variant="outline" size="compact" onClick={() => void cancel()} disabled={save.isPending}>Cancel</Button>
      </div>
    </form>
  );
}
