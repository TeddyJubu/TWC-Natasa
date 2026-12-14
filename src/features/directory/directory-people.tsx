// The directory's one dialog: a map star opens her Lexicon card in it, to turn over and open her page from. The
// grid's own cards turn over in place; the payload is the server's (`lexiconDirectoryQuery`, members and admins
// only), so the dialog shows nothing the card would not.
import * as React from "react";
import { DialogClose, DialogShell } from "@/ui";
import { LexiconCard } from "./LexiconCard";
import type { LexiconCard as Card } from "./lexicon-shape";
import type { BadgeId } from "@/features/badges/rules";

export function CardDialog({ card, badges, onClose }: { card: Card | null; badges?: readonly BadgeId[]; onClose: () => void }) {
  // Keep the last card while the dialog closes, so it never paints empty.
  const [c, setC] = React.useState(card);
  if (card && card !== c) setC(card);
  return (
    <DialogShell open={card !== null} onClose={onClose} size="bare" label={c ? c.name : "Member"}>
      {c && (
        <div className="lex-dialog">
          <DialogClose bare className="lex-dialog-x" aria-label="Close">×</DialogClose>
          <LexiconCard card={c} headingLevel={2} badges={badges} />
        </div>
      )}
    </DialogShell>
  );
}
