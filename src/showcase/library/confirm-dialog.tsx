import * as React from "react";
import { Button, ConfirmDialog } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Yes works for 1.6 s; `refuse` then says why it couldn't. */
function Ask({ words, danger, form, refuse }: { words: string; danger?: boolean; form?: boolean; refuse?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    if (!busy) return undefined;
    const t = setTimeout(() => { setBusy(false); setFailed(!!refuse); if (!refuse) setOpen(false); }, 1600);
    return () => clearTimeout(t);
  }, [busy, refuse]);
  return (
    <>
      <Button variant="outline" onClick={() => { setFailed(false); setOpen(true); }}>{words}</Button>
      <ConfirmDialog
        open={open} title={danger ? "Cancel this booking?" : "Move this booking?"} confirmLabel={danger ? "Cancel booking" : "Move it"} danger={danger} form={form} busy={busy}
        error={failed && "That didn’t work. Please try again."} onClose={() => setOpen(false)} onConfirm={() => { setFailed(false); setBusy(true); }}
      >
        <p>Tuesday 14 July, 6:00 PM. The other side is told by email.</p>
        {form && <div className="grid gap-1.5"><label htmlFor="demo-why" className="air-lbl">Reason (optional)</label><input id="demo-why" className="twc-input" /></div>}
      </ConfirmDialog>
    </>
  );
}

const entry: Entry = {
  id: "confirm-dialog", name: "ConfirmDialog", group: "Overlays", source: "src/ui/dialog.tsx",
  use: "A question before an action, focus on the safe answer. It stays open and spins while the action runs. In the signed-in shells a plain question is askConfirm().",
  render: () => (
    <Stage title="Ask, then answer" on="app">
      <State name="plain"><Ask words="Move" /></State>
      <State name="danger"><Ask words="Cancel" danger /></State>
      <State name="form: focus on the field"><Ask words="Cancel with a reason" danger form /></State>
      <State name="refused"><Ask words="Fails" refuse /></State>
    </Stage>
  ),
};
export default entry;
