import * as React from "react";
import { Button, CopyButton, DoneNote, Icon, useToast } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function ToastDemo() {
  const { toast, toastNode } = useToast();
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Button variant="outline" onClick={() => toast("Link copied", { done: true })}>It worked</Button>
        <Button variant="outline" onClick={() => toast("Couldn’t copy the link. You can copy it from the address bar.")}>It didn’t</Button>
      </div>
      {toastNode}
    </>
  );
}

function NoteDemo() {
  const [on, setOn] = React.useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="compact" onClick={() => setOn((was) => !was)}>{on ? "Take it away" : "Save question"}</Button>
      <DoneNote show={on}>Saved</DoneNote>
    </div>
  );
}

const entry: Entry = {
  id: "toast", name: "Toast, DoneNote, CopyButton", group: "Overlays", source: "src/ui/toast.tsx",
  use: "Short words that say something worked: useToast() at the window's foot when its button may be gone, a DoneNote beside the button, or on the button itself for a copy.",
  render: () => (
    <>
      <Stage title="Toast: press one, then the other" on="app"><ToastDemo /></Stage>
      <Stage title="Beside a button" on="app">
        <State name="press it"><NoteDemo /></State>
        <State name="there"><DoneNote show>Saved</DoneNote></State>
      </Stage>
      <Stage title="Copy" on="app">
        <State name="compact"><CopyButton value="https://example.com"><Icon name="copy" className="size-4" />Copy link</CopyButton></State>
        <State name="a short label"><CopyButton value="https://example.com">Copy</CopyButton></State>
        <State name="refused, with a way out"><div className="flex items-center gap-2.5"><CopyButton value={() => { throw new Error("refused"); }} failed="Couldn’t copy. The link is /f/host">Copy link</CopyButton></div></State>
      </Stage>
    </>
  ),
};
export default entry;
