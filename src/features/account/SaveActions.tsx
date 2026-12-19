import * as React from "react";
import { Button, Icon, SaveBar, TextButton } from "@/ui";

/**
 * /account's save bar (`SaveBar`, floating): there only while there is something to say — unsaved changes (Discard,
 * Preview, Save), a save in flight, a failed save, or "saved" for a moment after one — so a page with nothing to save
 * shows no Save button. An account with no directory card to preview gives no `onPreview`. Save submits `formId`, so every profile input (joined with `form=`) is validated natively.
 */
export function SaveActions({ formId, dirty, pending, saved, error, onSubmit, onDiscard, onPreview }: {
  formId: string; dirty: boolean; pending: boolean; saved: boolean; error: string | null;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; onDiscard: () => void; onPreview?: (e: React.MouseEvent<HTMLElement>) => void;
}) {
  return (
    <SaveBar
      place="float" className="col-span-full" error={error}
      state={pending ? "saving" : error ? "failed" : dirty ? "dirty" : saved ? "saved" : "rest"}
      status={pending ? "Saving…" : dirty ? "Unsaved changes" : saved ? "All changes saved" : ""}
    >
      <form id={formId} onSubmit={onSubmit} className="contents">
        {(dirty || pending) && (
          <>
            <TextButton look="quiet" onClick={onDiscard} disabled={pending} className="sm:mr-1.5">Discard<span className="sr-only"> changes</span></TextButton>
            {onPreview && <Button variant="outline" onClick={onPreview}><Icon name="eye" /><span>Preview<span className="sr-only sm:not-sr-only"> card</span></span></Button>}
            <Button type="submit" busy={pending} busyLabel="Saving…">Save changes <Icon name="arrow-right" /></Button>
          </>
        )}
      </form>
    </SaveBar>
  );
}
