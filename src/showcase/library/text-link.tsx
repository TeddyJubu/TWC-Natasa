import { TextAnchor, TextButton, TextLink } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "text-link", name: "TextLink", group: "Actions", source: "src/ui/link.tsx",
  use: "A link in a sentence, or an action that reads as one (TextButton).",
  render: () => (
    <Stage title="Looks">
      <State name='look="inline"'><p>Not sure yet? <TextLink to="/faq">Read the FAQ</TextLink> first.</p></State>
      <State name='look="quiet"'><TextLink look="quiet" to="/about">About the Collective</TextLink></State>
      <State name="TextAnchor newTab"><TextAnchor href="https://example.com" newTab>Our Instagram</TextAnchor></State>
      <State name="TextButton"><TextButton>Forgot password?</TextButton></State>
    </Stage>
  ),
};
export default entry;
