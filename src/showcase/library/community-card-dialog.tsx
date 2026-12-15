// The directory's card dialog: a map star opens her Lexicon card in it.
import * as React from "react";
import { CardDialog } from "@/features/directory/directory-people";
import type { LexiconCard } from "@/features/directory/lexicon-shape";
import { Button } from "@/ui";
import { lexBusiness, lexMember } from "@/showcase/lexicon-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Opener({ card, label }: { card: LexiconCard; label: string }) {
  const [open, setOpen] = React.useState<LexiconCard | null>(null);
  return (
    <>
      <Button variant="outline" size="compact" aria-haspopup="dialog" onClick={() => setOpen(card)}>{label}</Button>
      <CardDialog card={open} onClose={() => setOpen(null)} />
    </>
  );
}

const entry: Entry = {
  id: "card-dialog", name: "Card dialog", group: "Members", source: "src/features/directory/directory-people.tsx",
  use: "Where a map star opens her card on /directory: the card alone on the scrim, to turn over and open her page from. Escape or × closes it.",
  render: () => (
    <Stage title="Open it" on="app">
      <State name="a member"><Opener card={lexMember} label="Open Amara’s card" /></State>
      <State name="a Business member"><Opener card={lexBusiness} label="Open Simone’s card" /></State>
    </Stage>
  ),
};
export default entry;
