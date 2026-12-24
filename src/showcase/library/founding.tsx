import { FoundingName, FoundingSaid, FoundingSign } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "founding", name: "Founding sign", group: "Members", source: "src/ui/founding.tsx",
  use: "The mark of a founding member (profiles.founding), the Star dictionary's First light in link blue, before her name, never on her photo (the public sliding cards alone wear a badge there: public-member-card). FoundingName draws it with the first word, so the two never part; FoundingSaid says \"Founding member\" once for a screen reader where no badge on the page says it.",
  render: () => (
    <>
      {(["public", "app"] as const).map((on) => (
        <Stage key={on} title={`In a name, ${on} pages`} on={on}>
          <State name="16px"><p className="m-0 font-serif text-base"><FoundingName name="Ada Example" founding /></p></State>
          <State name="20px"><p className="m-0 font-serif text-xl"><FoundingName name="Ada Example" founding /></p></State>
          <State name="24px, card"><h3 className="m-0 font-serif text-2xl"><FoundingName name="Ada Example" founding /></h3><FoundingSaid /></State>
          <State name="40px, her page"><h2 className="m-0 font-serif text-[40px] leading-none"><FoundingName name="Ada Example" founding /></h2></State>
          <State name="no flag"><p className="m-0 font-serif text-2xl"><FoundingName name="Bea Example" /></p></State>
          <State name="narrow, wraps after the first word"><p className="m-0 w-28 font-serif text-2xl"><FoundingName name="Maria Gabriela Example" founding /></p></State>
        </Stage>
      ))}
      <Stage title="The sign alone" on="public"><State name="as drawn"><span className="text-[28px]"><FoundingSign /></span></State></Stage>
    </>
  ),
};
export default entry;
