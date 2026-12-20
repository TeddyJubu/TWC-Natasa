// A file Eve handed back to the admin: the card says what it is, as the server read it, and Download fetches it in her
// own browser from the page's own download, with the page's checks. Nothing on it came from the model's words, and the
// file itself never passes through Eve.
import * as React from "react";
import { downloadCsv } from "@/features/admin/mutations";
import { rsvpCsv } from "@/features/cal/admin-state";
import { adminCalRsvpsFn } from "@/features/cal/fns";
import { downloadFormCsv } from "@/features/forms/queries";
import { Button } from "@/ui";
import { sizeWords, type DownloadOffer, type DownloadRequest } from "./download-file";

function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Fetches and saves the file exactly as its page's Download does. */
export async function fetchDownload(request: DownloadRequest, name: string): Promise<void> {
  switch (request.kind) {
    case "applications":
    case "members":
      return downloadCsv(request.kind);
    case "form_answers":
      return downloadFormCsv(request.id);
    case "rsvps": {
      // The event page makes this CSV in the browser from its RSVP read, after its Show filter: the same here.
      const rows = await adminCalRsvpsFn({ data: { uid: request.uid, business: request.business } });
      const shown = request.status ? rows.filter((r) => r.status === request.status) : rows;
      return save(new Blob([rsvpCsv(shown)], { type: "text/csv;charset=utf-8" }), `${request.slug}-rsvps.csv`);
    }
    case "mail_attachment": {
      // The Mail page's own route: admin only, club mail only, never Spam, and it records the download.
      const response = await fetch(`/api/gmail/attachment/${encodeURIComponent(request.message)}/${encodeURIComponent(request.part)}`, { credentials: "same-origin" });
      if (!response.ok) throw new Error((await response.text().catch(() => "")).slice(0, 300) || "The attachment couldn’t be downloaded.");
      return save(await response.blob(), name);
    }
  }
}

export function DownloadCard({ offer, onDismiss }: { offer: DownloadOffer; onDismiss: () => void }) {
  const [state, setState] = React.useState<{ busy?: boolean; done?: boolean; error?: string }>({});
  const download = async () => {
    setState({ busy: true });
    try {
      await fetchDownload(offer.request, offer.name);
      setState({ done: true });
    } catch (error) {
      setState({ error: error instanceof Error && error.message ? error.message : "That didn’t download. Try again." });
    }
  };
  const csv = offer.rows !== undefined;
  return (
    <section aria-label={`Download: ${offer.label}`} tabIndex={-1} data-focus={`download-${offer.id}`} className="eve-once">
      <p className="font-medium">{offer.label}</p>
      <dl className="eve-fields">
        <div><dt>File</dt><dd>{offer.name}</dd></div>
        {csv && <div><dt>Rows</dt><dd>{offer.rows!.toLocaleString("en-US")}</dd></div>}
        {csv && <div><dt>Columns</dt><dd>{offer.columns!.toLocaleString("en-US")}</dd></div>}
        {offer.size !== undefined && <div><dt>Size</dt><dd>{sizeWords(offer.size)}</dd></div>}
      </dl>
      {csv && <p className="eve-when">Counted when Eve prepared it. Download reads it again, as its page does.</p>}
      {state.error && <p role="alert" className="eve-warn">{state.error}</p>}
      {state.done && <p role="status" className="eve-notice">Downloaded {offer.name}.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" size="compact" aria-label={`Dismiss the download: ${offer.label}`} onClick={onDismiss}>Dismiss</Button>
        <Button size="compact" aria-label={`Download ${offer.name}`} busy={state.busy} busyLabel="Downloading…" done={state.done} onClick={() => void download()}>Download</Button>
      </div>
    </section>
  );
}
