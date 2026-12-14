import * as React from "react";
import { Button, SaveBar, TextButton, type SaveState } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const WORDS: Record<SaveState, string> = { rest: "No unsaved changes", dirty: "Unsaved changes", saving: "Saving…", saved: "All changes saved", failed: "Unsaved changes" };
const why = "We couldn’t save it. Please try again.";

function Buttons({ state, onDiscard, onSave }: { state: SaveState; onDiscard?: () => void; onSave?: () => void }) {
  return (
    <>
      {state !== "rest" && state !== "saved" && <TextButton look="quiet" disabled={state === "saving"} onClick={onDiscard}>Discard</TextButton>}
      <Button size="compact" busy={state === "saving"} busyLabel="Saving…" disabled={state === "rest" || state === "saved"} onClick={onSave}>Save changes</Button>
    </>
  );
}

/** Type, then save: the first try is refused, the second one goes. */
function Sequence() {
  const [state, setState] = React.useState<SaveState>("rest");
  const tries = React.useRef(0);
  React.useEffect(() => {
    if (state !== "saving" && state !== "saved") return undefined;
    const t = setTimeout(() => setState(state === "saved" ? "rest" : tries.current % 2 ? "failed" : "saved"), state === "saved" ? 2500 : 1400);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <div className="flex min-h-64 w-full flex-col justify-between gap-6">
      <div className="grid w-full max-w-sm gap-1.5">
        <label htmlFor="demo-save" className="air-lbl">Type here, then save</label>
        <input id="demo-save" className="twc-input" onChange={() => setState("dirty")} />
      </div>
      <SaveBar place="float" state={state} status={WORDS[state]} error={state === "failed" && why}>
        {state !== "rest" && state !== "saved" && <Buttons state={state} onDiscard={() => setState("rest")} onSave={() => { tries.current += 1; setState("saving"); }} />}
      </SaveBar>
    </div>
  );
}

const entry: Entry = {
  id: "save-bar", name: "SaveBar", group: "Overlays", source: "src/ui/save-bar.tsx",
  use: "What an editor's unsaved work is doing, and its Discard and Save. One to an editor: it floats on /account, and ends a form in the admin.",
  render: () => (
    <>
      <Stage title="The sequence: dirty, saving, refused, saved, gone" on="app"><Sequence /></Stage>
      <Stage title="States" on="app">
        {(["rest", "dirty", "saving", "saved", "failed"] as const).map((state) => (
          <State key={state} name={`state="${state}"`} className="w-full">
            <SaveBar place="end" className="w-full" state={state} status={WORDS[state]} error={state === "failed" && why}><Buttons state={state} /></SaveBar>
          </State>
        ))}
        <State name="flush, in a card" className="w-full">
          <div className="w-full shadow-[0_0_0_1.5px_var(--color-sb-ink)]"><SaveBar place="foot" flush state="rest" status={WORDS.rest}><Buttons state="rest" /></SaveBar></div>
        </State>
      </Stage>
    </>
  ),
};
export default entry;
