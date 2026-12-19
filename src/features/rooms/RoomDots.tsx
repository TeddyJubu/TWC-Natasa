// Who's in the room, the prototype's .room: one dot each on a stone ground, tomato while she shows herself as online and
// hollow otherwise (which never says why), hers in ink while she is online, a first name under each. A dot opens her profile,
// the directory's own dialog, only when the server sent her address (the feed's rule for an author's name).
import * as React from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { memberBadgesQuery } from "@/features/badges/queries";
import { ProfileDialog } from "@/features/directory/directory-people";
import { badgesOf } from "@/features/directory/lexicon-text";
import { lexiconDirectoryQuery } from "@/features/lexicon/queries";
import { PHONE_DOTS } from "./channels";
import type { Room, RoomPerson } from "./queries";

const said = (p: RoomPerson) => `${p.me ? "You" : p.name}${p.online ? ", online" : ""}`;

function Dot({ person: p, busy, onOpen }: { person: RoomPerson; busy: boolean; onOpen: (slug: string) => void }) {
  const drawn = (
    <>
      <span aria-hidden className="air-who-dot" data-on={p.online || undefined} data-me={p.me} />
      <span aria-hidden className="air-who-n">{p.me ? "You" : p.name.split(" ")[0]}</span>
    </>
  );
  const { slug } = p;
  return slug && !p.me
    // eslint-disable-next-line no-restricted-syntax -- a dot on the field and the name under it: no library control is one
    ? <button type="button" aria-haspopup="dialog" aria-busy={busy || undefined} aria-label={said(p)} title={p.name} onClick={() => onOpen(slug)} className={cn("air-who", ring)}>{drawn}</button>
    : <span className="air-who" title={p.me ? undefined : p.name}>{drawn}<span className="sr-only">{said(p)}</span></span>;
}

/** The card of the dot she pressed, from the directory's cards, which are asked for at the first press. */
function useCard() {
  const [slug, setSlug] = React.useState<string | null>(null);
  const navigate = useNavigate();
  const off = slug ? {} : { enabled: false };
  const cards = useQuery({ ...lexiconDirectoryQuery, ...off });
  const badges = useQuery({ ...memberBadgesQuery, ...off }).data;
  const card = cards.data?.find((c) => c.slug === slug) ?? null;
  // No card to show (the read failed, or she has just left the directory): her page answers for itself.
  const none = slug !== null && !card && !cards.isFetching && (cards.isError || cards.isSuccess);
  React.useEffect(() => {
    if (!none) return;
    setSlug(null);
    void navigate({ to: "/members/$slug", params: { slug } });
  }, [none, slug, navigate]);
  return {
    open: setSlug, waiting: card ? null : slug,
    dialog: <ProfileDialog card={card} badges={card ? badgesOf(badges, card.key) : undefined} onClose={() => setSlug(null)} />,
  };
}

/** How loosely the dots stand: the fewer, the bigger each one's share of the field (twc-app.css). */
const crowd = (n: number) => (n <= 11 ? "few" : n <= 17 ? "some" : n <= 31 ? "many" : "full");

export function RoomDots({ people, more, online }: Pick<Room, "people" | "more" | "online">) {
  const card = useCard();
  const past = people.length > PHONE_DOTS ? people.length - PHONE_DOTS : 0;
  return (
    <div className="air-room">
      <ul aria-label="Members in this room" data-crowd={crowd(people.length)}>
        {/* No id is sent, so a dot is its place in the list. */}
        {people.map((p, i) => <li key={i} data-me={p.me}><Dot person={p} busy={!!p.slug && p.slug === card.waiting} onOpen={card.open} /></li>)}
        {more > 0 && <li className="air-room-more" data-for={past ? "wide" : undefined}>and {more} more</li>}
        {past > 0 && <li className="air-room-more" data-for="phone">and {past + more} more</li>}
      </ul>
      {online === 0 && <p className="air-room-quiet">No one is showing as online right now.</p>}
      {card.dialog}
    </div>
  );
}
