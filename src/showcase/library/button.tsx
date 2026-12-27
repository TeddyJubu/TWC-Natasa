import * as React from "react";
import { Button, ButtonAnchor, ButtonLink, Icon } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Press it: it works for 1.4 s, then says so for 1.6 s. */
function SaveDemo() {
  const [at, setAt] = React.useState<"rest" | "busy" | "done">("rest");
  React.useEffect(() => {
    if (at === "rest") return undefined;
    const t = setTimeout(() => setAt(at === "busy" ? "done" : "rest"), at === "busy" ? 1400 : 1600);
    return () => clearTimeout(t);
  }, [at]);
  return <Button busy={at === "busy"} busyLabel="Saving…" done={at === "done"} onClick={() => setAt("busy")}>{at === "done" ? "Saved" : "Save changes"}</Button>;
}

const entry: Entry = {
  id: "button", name: "Button", group: "Actions", source: "src/ui/button.tsx",
  use: "Every action. One primary to a view; a page of this site is a ButtonLink, anywhere else a ButtonAnchor.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`Variants and sizes, ${on} pages`} on={on}>
          {(["md", "caps", "compact", "small"] as const).map((size) => (
            <State key={size} name={`size="${size}"`}>
              <div className="flex flex-wrap gap-3">
                <Button size={size}>Join us</Button>
                <Button size={size} variant="outline">See events</Button>
                <Button size={size} variant="danger">Delete</Button>
                <Button size={size} variant="blue">Open</Button>
              </div>
            </State>
          ))}
        </Stage>
      ))}
      <Stage title="States">
        <State name="rest"><Button>Save changes</Button></State>
        <State name="disabled"><Button disabled>Save changes</Button></State>
        <State name="busy"><Button busy busyLabel="Saving…">Save changes</Button></State>
        <State name="done"><Button done>Saved</Button></State>
        <State name="outline busy"><Button variant="outline" busy busyLabel="Sending…">Send</Button></State>
        <State name="press me"><SaveDemo /></State>
        <State name="with an icon"><Button variant="outline"><Icon name="download" className="size-4" />Download CSV</Button></State>
      </Stage>
      <Stage title="Quiet: a frame from sm, a plain underlined word on phones" on="app">
        <State name="outline-quiet"><Button size="compact" variant="outline-quiet">Replace photo</Button></State>
        <State name="danger-quiet"><Button size="compact" variant="danger-quiet">Remove</Button></State>
      </Stage>
      <Stage title="On an ink field" on="ink"><Button variant="paper">Join us</Button></Stage>
      <Stage title="On an ink card" on="ink"><Button variant="butter">Upgrade to Business</Button></Stage>
      <Stage title="On cobalt" on="cobalt"><Button variant="on-cobalt">Become a Member</Button></Stage>
      <Stage title="As links">
        <State name="ButtonLink"><ButtonLink to="/events">See events</ButtonLink></State>
        <State name="ButtonAnchor newTab"><ButtonAnchor variant="outline" href="https://example.com" newTab>RSVP on Luma</ButtonAnchor></State>
      </Stage>
    </>
  ),
};
export default entry;
