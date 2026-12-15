import { useQuery } from "@tanstack/react-query";
import { DialogClose, DialogShell, Loading, LoadError } from "@/ui";
import { LexiconCard } from "@/features/directory/LexiconCard";
import { badgesOf } from "@/features/directory/lexicon-text";
import { memberBadgesQuery } from "@/features/badges/queries";
import { conOf } from "@/features/directory/people";
import type { LexiconCard as Card } from "@/features/directory/lexicon-shape";
import { lexiconProfileQuery } from "@/features/lexicon/queries";
import { memberSlug } from "@/features/members/map";

/** Her card as it stands on /account (unsaved edits included): the facts the card's front shows. */
export type PassFacts = {
  full_name: string; role_title: string; business: string; neighborhood: string | null;
  catalogue_number: number | null; approved: boolean; avatar?: string;
};

/**
 * "View directory card" (and the save bar's Preview): her own Lexicon card, the card members see in the directory, front
 * and back, in the directory's card dialog. It is the server's card for her page (her answers, tier, badges, star) with
 * her unsaved edits to the front laid over it, so Preview shows them. Only an approved member has a card; the card
 * colour she once picked is not on it (the Lexicon card wears her constellation's colour).
 */
export function PassDialog({ open, onClose, facts }: { open: boolean; onClose: () => void; facts: PassFacts }) {
  const slug = facts.catalogue_number === null ? undefined : memberSlug({ name: facts.full_name, catalogueNumber: facts.catalogue_number });
  const hasCard = facts.approved && slug !== undefined;
  const page = useQuery({ ...lexiconProfileQuery(slug ?? ""), ...(open && hasCard ? {} : { enabled: false }) });
  const badges = useQuery({ ...memberBadgesQuery, ...(open && hasCard ? {} : { enabled: false }) }).data;
  const base = page.data?.card;
  // Her draft name, blank included (the save would leave it blank too).
  const name = facts.full_name.trim() || "Your name";
  const card: Card | undefined = base && {
    ...base,
    name,
    role: facts.role_title,
    business: facts.business,
    neighborhood: facts.neighborhood ?? "",
    constellation: facts.neighborhood ? conOf(facts.neighborhood) : undefined,
    image: facts.avatar,
    imageAlt: facts.avatar ? `${name}’s portrait` : undefined,
  };

  return (
    <DialogShell open={open} onClose={onClose} size="bare" label={hasCard ? name : "Your directory card"}>
      <div className="lex-dialog">
        <DialogClose bare className="lex-dialog-x" aria-label="Close your directory card">×</DialogClose>
        {!hasCard ? <p className="lex-sheet p-6 text-sm">Your directory card is drawn once you’re welcomed in: your star number, your colour and your lexicon on its back.</p>
          : card ? <LexiconCard card={card} headingLevel={2} badges={badgesOf(badges, card.key)} />
          : page.isError ? <LoadError message="We couldn’t load your card." onRetry={() => page.refetch()} />
          : <div className="lex-sheet p-6 text-sm"><Loading>Loading your card…</Loading></div>}
      </div>
    </DialogShell>
  );
}
