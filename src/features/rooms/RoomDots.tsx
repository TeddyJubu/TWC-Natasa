// Who's in the room, the prototype's .room: one dot each on a stone ground, filled while she is online, hers in ink, a first
// name under it. A dot links to her page only when the server sent its address (the feed's rule for an author's name).
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import type { Room, RoomPerson } from "./queries";

const said = (p: RoomPerson) => `${p.me ? "You" : p.name}${p.online ? ", online" : ""}`;

function Dot({ person: p }: { person: RoomPerson }) {
  const drawn = (
    <>
      <span aria-hidden className="air-who-dot" data-on={p.online || undefined} data-me={p.me} />
      <span aria-hidden className="air-who-n">{p.me ? "You" : p.name.split(" ")[0]}</span>
    </>
  );
  return p.slug && !p.me
    ? <Link to="/members/$slug" params={{ slug: p.slug }} aria-label={said(p)} title={p.name} className={cn("air-who", ring)}>{drawn}</Link>
    : <span className="air-who" title={p.me ? undefined : p.name}>{drawn}<span className="sr-only">{said(p)}</span></span>;
}

export function RoomDots({ people, more }: Pick<Room, "people" | "more">) {
  return (
    <div className="air-room">
      {people.length === 0 ? <p className="air-room-quiet">No one is online here right now.</p> : (
        <ul aria-label="In this room">
          {/* No id is sent, so a dot is its place in the list. */}
          {people.map((p, i) => <li key={i}><Dot person={p} /></li>)}
          {more > 0 && <li className="air-room-more">and {more} more</li>}
        </ul>
      )}
    </div>
  );
}
