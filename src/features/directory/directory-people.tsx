// The directory's one dialog: a map star opens her Lexicon card in it, to turn over and open her page from. The
// grid's own cards turn over in place; the payload is the server's (`lexiconDirectoryQuery`, members and admins
// only), so the dialog shows nothing the card would not.
import * as React from "react";
import { Dialog, DialogClose, DialogContent } from "@ui-sdk/react/dialog";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { LexiconCard } from "./LexiconCard";
import type { LexiconCard as Card } from "./lexicon-shape";
import type { BadgeId } from "@/features/badges/rules";

export function CardDialog({ card, badges, onClose }: { card: Card | null; badges?: readonly BadgeId[]; onClose: () => void }) {
  // Keep the last card while the dialog closes, so it never paints empty.
  const [c, setC] = React.useState(card);
  if (card && card !== c) setC(card);
  return (
    <Dialog open={card !== null} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent aria-label={c ? c.name : "Member"} className="dprof-dialog">
        <div className="dprof-center">
          {c && (
            <div className="lex-dialog">
              <DialogClose className={cn("lex-dialog-x", ring)} aria-label="Close">×</DialogClose>
              <LexiconCard card={c} headingLevel={2} badges={badges} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
