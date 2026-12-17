import * as React from "react";
import { Button, Dialog, DialogClose, DialogPresence } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** A form in a dialog: it sends for 1.4 s, is refused once, then sent. */
function FormDemo() {
  const [open, setOpen] = React.useState(false);
  const [tries, setTries] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (!busy) return undefined;
    const t = setTimeout(() => { setBusy(false); setTries((n) => n + 1); }, 1400);
    return () => clearTimeout(t);
  }, [busy]);
  const sent = tries > 1;
  return (
    <>
      <Button variant="outline" onClick={() => { setTries(0); setOpen(true); }}>Book a coffee</Button>
      <Dialog
        open={open} onClose={() => setOpen(false)} title="Coffee with Ines?" busy={busy}
        error={tries === 1 && !busy && "We couldn’t send it. Please try again."}
        {...(!sent && { description: "We’ll email Ines your name and your email address, so she can reply to you directly.", onSubmit: (e) => { e.preventDefault(); setBusy(true); } })}
        footer={sent ? <DialogClose variant="primary">Done</DialogClose> : <><DialogClose>Cancel</DialogClose><Button type="submit" size="compact" busy={busy} busyLabel="Sending…">Ask for a coffee</Button></>}
      >
        {sent ? <p role="status">Sent. She’ll write to you to say yes or find a time.</p> : (
          <div className="grid gap-1.5">
            <label htmlFor="demo-line" className="air-lbl">A line for Ines (optional)</label>
            <textarea id="demo-line" rows={3} className="twc-input" />
          </div>
        )}
      </Dialog>
    </>
  );
}

function Plain({ size, long, words }: { size: "sm" | "md" | "lg" | "xl"; long?: boolean; words: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>{words}</Button>
      <DialogPresence when={open}>
        {() => (
          <Dialog size={size} onClose={() => setOpen(false)} title={long ? "House rules" : "Ines Moreau"} description="A dialog of this size, with its title, a line under it and a body." footer={<DialogClose variant="primary">Done</DialogClose>}>
            {Array.from({ length: long ? 14 : 1 }, (_, i) => (
              <p key={i}>{long && `${i + 1}. `}The title and the buttons stay where they are while this part scrolls, and a shade under the title says there is more above.</p>
            ))}
          </Dialog>
        )}
      </DialogPresence>
    </>
  );
}

const entry: Entry = {
  id: "dialog", name: "Dialog", group: "Overlays", source: "src/ui/dialog.tsx",
  use: "One task over the page. A question is a ConfirmDialog; in the signed-in shells, askConfirm. On a phone it rests on the foot of the screen.",
  render: () => (
    <>
      <Stage title="Sizes" on="app">
        <State name='size="sm"'><Plain size="sm" words="Small" /></State>
        <State name='size="md"'><Plain size="md" words="Medium" /></State>
        <State name='size="lg"'><Plain size="lg" words="Large" /></State>
        <State name='size="xl"'><Plain size="xl" words="Extra large" /></State>
      </Stage>
      <Stage title="What it holds" on="app">
        <State name="a form: busy, refused, then sent"><FormDemo /></State>
        <State name="a long body scrolls"><Plain size="md" long words="Long" /></State>
      </Stage>
      <Stage title="On a public page"><Plain size="md" words="Medium" /></Stage>
    </>
  ),
};
export default entry;
