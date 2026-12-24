// /admin/guests: the guest waiver (task SYE-70), plain text an admin writes. A guest reads it and accepts it before a
// member's invitation puts her on an event's list, and the words she accepted are kept with her acceptance. While it is
// empty, Bring a guest is off everywhere and says nothing; emptying it asks first.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, DoneNote, Field, FormAlert, LoadError, Loading, Notice, Textarea } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { Card } from "@/app/layout/app-ui";
import { cn } from "@/index";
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
      {saved.isError && !saved.data ? <LoadError message={errorMessage(saved.error)} error={saved.error} onRetry={() => saved.refetch()} />
        : !saved.data ? <Loading className="px-3.5 py-3.5">Loading the waiver…</Loading>
        : <WaiverForm saved={saved.data} save={save} />}
    </Card>
  );
}

function WaiverForm({ saved, save }: { saved: { body: string; invited: number; accepted: number }; save: ReturnType<typeof useSetGuestWaiver> }) {
  const [body, setBody] = React.useState(saved.body);
  // New saved words (hers, or another admin's seen on a refetch) replace the field only while it holds no edit of hers;
  // over an edit they are shown beside it, so saving hers over them is her choice.
  const [theirs, setTheirs] = React.useState(false);
  const [base, setBase] = React.useState(saved.body);
  if (saved.body !== base) {
    setBase(saved.body);
    if (tidy(body) === base) setBody(saved.body);
    else setTheirs(tidy(body) !== saved.body);
  }
  const id = React.useId();
  const dirty = tidy(body) !== saved.body;
  useUnsavedGuard(dirty, "the guest waiver");
  const on = saved.body !== "";
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!dirty || save.isPending) return;
    if (on && !tidy(body) && !(await askConfirm("Empty the waiver? Bring a guest turns off: no member can invite a guest, and invitations already sent can’t be accepted until a waiver is saved again.", "Empty it", true))) return;
    save.mutate({ body, was: base }, { onSuccess: () => setTheirs(false) });
  }
  return (
    <form className="grid gap-3 py-3" onSubmit={(e) => void submit(e)}>
      <p className={cn(meta, "text-sb-ink")}>
        {on ? "Bring a guest is on." : "Bring a guest is off until a waiver is saved."}
        {saved.invited > 0 && ` ${saved.invited} invitation${saved.invited === 1 ? "" : "s"} so far, ${saved.accepted} accepted.`}
      </p>
      <Field id={`${id}-waiver`} label="Waiver (plain text; line breaks are kept)" count={body.length} max={WAIVER_MAX}>
        <Textarea className="min-h-[240px] max-sm:min-h-[50svh]" value={body} maxLength={WAIVER_MAX} disabled={save.isPending}
          onChange={(e) => { save.reset(); setBody(e.target.value); }} />
      </Field>
      <p className={meta}>A guest who has already accepted keeps the words she accepted. Changing it asks anyone who opens her invitation to read the new one.</p>
      {theirs && dirty && (
        <Notice tone="pending" action={<Button variant="outline" size="compact" onClick={() => { setBody(saved.body); setTheirs(false); save.reset(); }}>Use the saved words</Button>}>
          <p className="text-sm"><strong>Another admin has changed the waiver since you opened it.</strong> Saving yours replaces hers, which now reads:</p>
          <p className="mt-2 text-sm wrap-anywhere whitespace-pre-line">{saved.body || "(empty)"}</p>
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" busy={save.isPending} busyLabel="Saving…" disabled={!dirty}>Save waiver</Button>
        <DoneNote show={save.isSuccess && !dirty}>Saved</DoneNote>
        {save.isError && <FormAlert>{errorMessage(save.error)}</FormAlert>}
      </div>
    </form>
  );
}
