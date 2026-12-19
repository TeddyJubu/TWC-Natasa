// The directory's profile dialog: View profile, a portrait or a map star opens it.
import * as React from "react";
import { ProfileDialog } from "@/features/directory/directory-people";
import type { LexiconCard } from "@/features/directory/lexicon-shape";
import { Button } from "@/ui";
import { lexBusiness, lexDirectory, lexMember, lexNoPhoto } from "@/showcase/lexicon-fixtures";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Opener({ card, label, own }: { card: LexiconCard; label: string; own?: boolean }) {
  const [open, setOpen] = React.useState<LexiconCard | null>(null);
  return (
    <>
      <Button variant="outline" size="compact" aria-haspopup="dialog" onClick={() => setOpen(card)}>{label}</Button>
      <ProfileDialog card={open} own={own} onClose={() => setOpen(null)} />
    </>
  );
}

const entry: Entry = {
  id: "card-dialog", name: "Profile dialog", group: "Members", source: "src/features/directory/directory-people.tsx",
  use: "Her profile over /directory: portrait, badges, work, line, answers and links, with Say hi and the way to her page. Escape or × closes it.",
  render: () => (
    <Stage title="Open it" on="app">
      <State name="a member"><Opener card={lexMember} label="Open Amara’s profile" /></State>
      <State name="Business, with every fact"><Opener card={lexDirectory[0]!} label="Open Simone’s profile" /></State>
      <State name="no portrait, little filled in"><Opener card={lexNoPhoto} label="Open Thao’s profile" /></State>
      <State name="the reader’s own (no Say hi)"><Opener card={lexBusiness} own label="Open your profile" /></State>
    </Stage>
  ),
};
export default entry;
