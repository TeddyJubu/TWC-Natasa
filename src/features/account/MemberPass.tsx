import { useQuery } from "@tanstack/react-query";
import { DialogClose, DialogShell, Loading, LoadError } from "@/ui";
import { LexiconCard, Polaroid } from "@/features/directory/LexiconCard";
import { conName } from "@/features/directory/constellations";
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
 * her unsaved edits to the front laid over it, so Preview shows them. Only an approved member has a card; before that it
 * is her draft (`DraftCard`). The card colour she once picked is not on either (the Lexicon card wears her
 * constellation's colour). `finalFocus` is where focus goes as it closes (the control that opened it, else the head's).
 */
export function PassDialog({ open, onClose, facts, finalFocus }: {
  open: boolean; onClose: () => void; facts: PassFacts; finalFocus?: () => HTMLElement | null | undefined;
}) {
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
    <DialogShell open={open} onClose={onClose} size="bare" label={hasCard ? name : "Your draft directory card"} finalFocus={finalFocus}>
      <div className="lex-dialog">
        <DialogClose bare className="lex-dialog-x" aria-label="Close your directory card">×</DialogClose>
        {!hasCard ? <DraftCard facts={facts} />
          : card ? <LexiconCard card={card} headingLevel={2} badges={badgesOf(badges, card.key)} />
          : page.isError ? <LoadError message="We couldn’t load your card." onRetry={() => page.refetch()} />
          : <div className="lex-sheet p-6 text-sm"><Loading>Loading your card…</Loading></div>}
      </div>
    </DialogShell>
  );
}

/**
 * Before she is welcomed in (owner's decision, 2026-12-16): her card's front as it stands, drawn from the facts she has
 * set (unsaved edits included) and stamped as a draft. A fact she hasn't set is dropped, never filled in; there is no
 * star number yet ("Star #—"), no back, no link to a page she doesn't have, and no colour to pick.
 */
export function DraftCard({ facts }: { facts: PassFacts }) {
  const name = facts.full_name.trim();
  const hood = facts.neighborhood?.trim() || "";
  const con = hood ? conOf(hood) : undefined;
  const work = [facts.role_title.trim(), facts.business.trim()].filter(Boolean).join(" · ");
  return (
    <article className="lex-card lex-card--draft" data-con={con} aria-label={name ? `${name}, draft card` : "Your draft card"}>
      <div className="lex-inner">
        <div className="lex-face lex-front">
          <p className="lex-tab">
            {con && <span>{conName(con)}</span>}
            <span className="lex-tab-no"><span aria-hidden>Star #—</span><span className="sr-only">No star number yet</span></span>
          </p>
          <Polaroid
            card={{ name, catalogueNumber: 0, image: facts.avatar, imageAlt: facts.avatar ? (name ? `${name}’s portrait` : "Your portrait") : undefined }}
            sizes="240px" eager
          />
          {name && <h2 className="lex-name">{name}</h2>}
          {work && <p className="lex-work">{work}</p>}
          {hood && <p className="lex-meta"><span className="lex-pill">{hood}</span></p>}
          <p className="lex-draft"><b>Draft</b> <span>— drawn for real once you’re welcomed in</span></p>
        </div>
      </div>
    </article>
  );
}
