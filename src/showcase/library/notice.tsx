import * as React from "react";
import { Button, LoadError, Notice } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Try again works for 1.2 s; the second time it loads. */
function RetryDemo() {
  const [tries, setTries] = React.useState(0);
  const retry = () => new Promise<void>((done) => setTimeout(() => { setTries((n) => n + 1); done(); }, 1200));
  return tries < 2 ? <LoadError message="We couldn’t load the calendar right now." onRetry={retry} /> : <p>The calendar is here. <button type="button" className="air-link" onClick={() => setTries(0)}>Start over</button></p>;
}

function DismissDemo() {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="flex w-full flex-col items-start gap-3">
      <Button size="compact" variant="outline" onClick={() => setOpen(true)}>Save</Button>
      {open && <Notice tone="ok" icon="check" onDismiss={() => setOpen(false)} className="w-full"><p>Saved. Members see it now.</p></Notice>}
    </div>
  );
}

const entry: Entry = {
  id: "notice", name: "Notice, LoadError", group: "Display", source: "src/ui/notice.tsx",
  use: "What the page has to tell her, where the thing it is about is. `pending` is something waiting on someone: a draft to publish, a spot to fill, a change to look at. LoadError is a read that failed, with its Try again. Something she did that worked gets a toast, not a notice, unless it must stay.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`Tones, ${on} pages`} on={on} className="flex-col items-stretch">
          <Notice title="One more thing"><p>Bring a notebook. We start at 6:30.</p></Notice>
          <Notice tone="ok" title="You’re on the list"><p>We’ll email you when the next one is set.</p></Notice>
          <Notice tone="pending" title="Waiting on a reply"><p>We’ve asked the host. You’ll hear from us within a week.</p></Notice>
          <Notice tone="danger" title="We couldn’t send that yet"><p>Check your connection and send it again. Nothing you wrote is lost.</p></Notice>
        </Stage>
      ))}
      <Stage title="With an icon, an action, a close" on="app" className="flex-col items-stretch">
        <Notice icon="lock"><p>Full members post on the feed. You can read everything.</p></Notice>
        <Notice icon="bell" title="Turn on notifications" action={<Button size="compact">Turn on</Button>} onDismiss={() => {}}><p>So an introduction doesn’t wait for a week.</p></Notice>
        <Notice tone="pending" action={<div className="flex flex-wrap gap-2"><Button size="compact" variant="outline">Publish to members only</Button><Button size="compact">Publish</Button></div>}>
          <p><strong>Not published.</strong> It isn’t on the calendar or in search, and only admins can open it.</p>
        </Notice>
        <Notice tone="pending" className="text-sm"><p>A spot is open. Add the first in line as going, then let her know.</p></Notice>
        <LoadError message="We couldn’t load the member directory right now." onRetry={() => {}} />
        <LoadError message="We couldn’t load this, and there is nothing to retry." />
      </Stage>
      <Stage title="In use" on="app">
        <State name="try again: fails once, then loads" className="w-full"><RetryDemo /></State>
        <State name="dismiss" className="w-full"><DismissDemo /></State>
      </Stage>
    </>
  ),
};
export default entry;
