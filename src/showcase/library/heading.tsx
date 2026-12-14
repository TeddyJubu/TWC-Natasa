import { Eyebrow, Heading, Index, Lede } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "heading", name: "Heading, Eyebrow, Lede, Index", group: "Display", source: "src/ui/heading.tsx",
  use: "A page’s words above its content: one display headline, an eyebrow over it, a line or two under it. level is the outline, size the look.",
  render: () => (
    <>
      <Stage title="A page head"><div><Eyebrow className="mb-3.5">For members</Eyebrow><Heading level={2} size="display">Find <i>your people</i></Heading><Lede className="mt-4.5">A collective of women in Brooklyn, Queens and Manhattan who meet, trade and work together.</Lede></div></Stage>
      <Stage title="Sizes" className="flex-col">
        {(["display", "lg", "md", "sm"] as const).map((size) => <State key={size} name={size}><Heading level={4} size={size}>The women behind the club</Heading></State>)}
      </Stage>
      <Stage title="On the signed-in pages" on="app"><State name="Eyebrow"><Eyebrow>members</Eyebrow></State><State name="Index"><Index>Nº 007</Index></State></Stage>
    </>
  ),
};
export default entry;
