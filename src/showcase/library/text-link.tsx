import * as React from "react";
import { TextAnchor, TextButton, TextLink } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Press one: its word goes paper on ink; press it again, or another, to turn it off. */
function KindsDemo() {
  const [on, setOn] = React.useState<string | null>("Offer");
  return (
    <div role="group" aria-label="What kind of post" className="flex gap-3.5">
      {["Event", "Ask", "Offer"].map((k) => <TextButton key={k} look="tool" aria-pressed={on === k} onClick={() => setOn(on === k ? null : k)}>{k}</TextButton>)}
    </div>
  );
}

const entry: Entry = {
  id: "text-link", name: "TextLink", group: "Actions", source: "src/ui/link.tsx",
  use: "A link in a sentence, or an action that reads as one (TextButton).",
  render: () => (
    <>
    <Stage title="Looks">
      <State name='look="inline"'><p>Not sure yet? <TextLink to="/faq">Read the FAQ</TextLink> first.</p></State>
      <State name='look="quiet"'><TextLink look="quiet" to="/about">About the Collective</TextLink></State>
      <State name="TextAnchor newTab"><TextAnchor href="https://example.com" newTab>Our Instagram</TextAnchor></State>
      <State name="TextButton"><TextButton>Forgot password?</TextButton></State>
    </Stage>
    <Stage title="On or off, in the signed-in tools" on="app">
      <State name='TextButton look="tool" aria-pressed'><KindsDemo /></State>
    </Stage>
    </>
  ),
};
export default entry;
