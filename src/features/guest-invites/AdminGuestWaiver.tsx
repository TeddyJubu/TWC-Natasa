// /admin/guests: the guest waiver (task SYE-70), plain text an admin writes. A guest reads it and accepts it before a
// member's invitation puts her on an event's list, and the words she accepted are kept with her acceptance. While it is
// empty, Bring a guest is off everywhere and says nothing; emptying it asks first.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { DoneNote } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { Card, InlineError } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { fieldClass, primaryButton } from "@/app/layout/app-classes";
import { errorMessage } from "@/features/account/helpers";
import { WAIVER_MAX } from "./guest-invites";
import { adminGuestWaiverQuery, useSetGuestWaiver } from "./queries";

const meta = "text-[13px]/[1.5] text-app-muted";
const tidy = (s: string) => s.replace(/\r\n?/g, "\n").trim();

export function GuestWaiverPanel() {
  const saved = useQuery(adminGuestWaiverQuery);
  // Held here, not in the form: a save remounts the form on the new words, and its "Saved" must outlive that.
  const save = useSetGuestWaiver();
  return (
    <Card id="guests" title="Guest waiver" subtitle="What a member’s invited guest reads and accepts before she’s on the list. Empty, Bring a guest is off.">
      {saved.isError ? <InlineError message={errorMessage(saved.error)} onRetry={() => void saved.refetch()} />
        : !saved.data ? <p className={meta}>Loading the waiver…</p>
        : <WaiverForm saved={saved.data} save={save} />}
    </Card>
  );
}

function WaiverForm({ saved, save }: { saved: { body: string; invited: number; accepted: number }; save: ReturnType<typeof useSetGuestWaiver> }) {
  const [body, setBody] = React.useState(saved.body);
  // New saved words (hers, or another admin's seen on a refetch) replace the field only while it holds no edit of hers.
  const [base, setBase] = React.useState(saved.body);
  if (saved.body !== base) {
    setBase(saved.body);
    if (tidy(body) === base) setBody(saved.body);
  }
  const id = React.useId();
  const dirty = tidy(body) !== saved.body;
  useUnsavedGuard(dirty, "the guest waiver");
  const on = saved.body !== "";
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!dirty || save.isPending) return;
    if (on && !tidy(body) && !(await askConfirm("Empty the waiver? Bring a guest turns off: no member can invite a guest, and invitations already sent can’t be accepted until a waiver is saved again.", "Empty it", true))) return;
    save.mutate(body);
  }
  return (
    <form className="grid gap-3 py-3 sm:px-3.5" onSubmit={(e) => void submit(e)}>
      <p className={cn(meta, "text-sb-ink")}>
        {on ? "Bring a guest is on." : "Bring a guest is off until a waiver is saved."}
        {saved.invited > 0 && ` ${saved.invited} invitation${saved.invited === 1 ? "" : "s"} so far, ${saved.accepted} accepted.`}
      </p>
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-waiver`} className={meta}>Waiver (plain text; line breaks are kept)</label>
        <textarea id={`${id}-waiver`} className={cn(fieldClass, "min-h-[240px] font-sans max-sm:min-h-[50svh]")} value={body} maxLength={WAIVER_MAX} disabled={save.isPending}
          onChange={(e) => { save.reset(); setBody(e.target.value); }} />
      </div>
      <p className={meta}>A guest who has already accepted keeps the words she accepted. Changing it asks anyone who opens her invitation to read the new one.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={!dirty || save.isPending} className={primaryButton}>{save.isPending ? "Saving…" : "Save waiver"}</button>
        <DoneNote show={save.isSuccess && !dirty}>Saved</DoneNote>
        {save.isError && <p role="alert" className="text-sm">{errorMessage(save.error)}</p>}
      </div>
    </form>
  );
}
