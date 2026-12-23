// The design canvas's inline headline and experience tiles (docs/design-canvas/, inlineHead() + tiles()): seven ways to
// take part as colour tiles, in the owner's prototype's words, with film photos between them (12 cells: 6 / 3 / 2 across).
// The photos are the club's own, captioned as the prototype has them (owner's request, 2026-12-16); the Zoom one is the
// prototype's call with every name label cut away (owner's request, 2026-12-24; src/assets/photography/home/CREDITS.md).
// The tiles are descriptions, not links (the calendar is one link under them on
// the home page, and /events is where they sit).
import zoomCall from "@/assets/photography/home/tile-zoom.webp";
import coffeeGroup from "@/assets/photography/home/tile-coffee-group.webp";
import volleyball from "@/assets/photography/home/tile-volleyball2.webp";
import garden from "@/assets/photography/home/tile-group-garden.webp";
import halloween from "@/assets/photography/home/tile-halloween.webp";
import { Photo } from "@/ui";

const XP = [
  { k: "Constellation Zooms", h: "A monthly call with your own Constellation to share updates, ask for introductions, and follow up on what you’re working on.", a: ["Included in membership", "Your Constellation"], field: "bg-sb-ev-green" },
  { k: "Coffee Connections", h: "A small neighborhood coffee gathering where there’s time for a real conversation. New dates posted as they’re announced.", a: ["Included in membership", "First visit complimentary for invited guests", "Drinks purchased separately"], field: "bg-sb-ev-marigold" },
  { k: "Constellation Meetups", h: "A larger, in-person gathering for each Constellation, with time for introductions and member spotlights.", a: ["Included in membership", "Your Constellation"], field: "bg-sb-ev-pink" },
  { k: "Expert Panels", h: "A focused conversation with two or three women who have firsthand experience with the topic, followed by audience Q&A.", a: ["Ticketed", "Member pricing", "Open to guests"], field: "bg-sb-ev-violet" },
  { k: "Hands-on Workshops", h: "A guided working session where you leave with something you can use, such as a revised pitch or a plan for your next launch.", a: ["Ticketed", "Member pricing", "Guest access by event"], field: "bg-sb-ev-tangerine" },
  { k: "Incubator Growth Sessions", h: "A small group that meets over several sessions to work through a specific business goal and follow up on progress.", a: ["Members only", "Separate paid program"], field: "bg-sb-cobalt twc-tile--dark" },
  { k: "Happy Hours", h: "An informal evening to meet members in your neighborhood. New dates posted as they’re announced.", a: ["Included in membership", "First visit complimentary for invited guests", "Drinks purchased separately"], field: "bg-sb-ev-coral" },
] as const;
const PHOTOS: Record<"zoom" | "coffee" | "volleyball" | "garden" | "halloween", { src: string; alt: string; caption?: string }> = {
  zoom: { src: zoomCall, alt: "Nine members of the Collective together on a monthly Zoom call", caption: "Zoom night" },
  coffee: { src: coffeeGroup, alt: "A big group of members smiling around a café table at a Coffee Connection", caption: "Coffee, Greenpoint" },
  volleyball: { src: volleyball, alt: "Members of the NBWC volleyball league with a ball on an indoor court", caption: "Volleyball League" },
  garden: { src: garden, alt: "A large group of Collective members together in a garden under string lights", caption: "Milk & Roses, Greenpoint" },
  halloween: { src: halloween, alt: "Two members in colorful wigs smiling at the NBWC Halloween party", caption: "Halloween, Williamsburg" },
};
type Cell = { tile: number } | { photo: keyof typeof PHOTOS };
const GRID: Cell[] = [
  { tile: 0 }, { photo: "zoom" }, { tile: 1 }, { photo: "coffee" }, { tile: 2 }, { tile: 3 },
  { photo: "volleyball" }, { tile: 4 }, { photo: "garden" }, { tile: 5 }, { tile: 6 }, { photo: "halloween" },
];
const no = (i: number) => String(i + 1).padStart(2, "0");

/** The headline (`h1` where it opens the page) and the twelve cells. */
export function Experiences({ heading: H = "h2" }: { heading?: "h1" | "h2" }) {
  const T = H === "h1" ? "h2" : "h3"; // the tiles' titles sit one level under the headline
  return (
    <section aria-labelledby="xp-title">
      <H id="xp-title" className="twc-inline">
        Zooms <span aria-hidden className="twc-inline__star">✺</span> Coffee <span aria-hidden className="twc-chipmark twc-chipmark--green" /> Meetups, panels <em>and</em> happy hours <span aria-hidden className="twc-inline__star">✺</span> workshops <em>that move you</em> forward
      </H>
      <div className="twc-grid6">
        {GRID.map((cell) => {
          if ("photo" in cell) {
            const p = PHOTOS[cell.photo];
            return (
              <figure key={cell.photo} className="twc-tile twc-tile--photo">
                <Photo src={p.src} alt={p.alt} loading="lazy" decoding="async" className="twc-tile__film" />
                {p.caption && <figcaption>{p.caption}</figcaption>}
              </figure>
            );
          }
          const x = XP[cell.tile];
          return (
            <article key={x.k} className={`twc-tile ${x.field}`}>
              <div><span className="no">{no(cell.tile)}</span><T>{x.k}</T><p className="h">{x.h}</p></div>
              <p className="p">{x.a.map((line, i) => <span key={line} className="block">{i > 0 && <span className="sr-only"> · </span>}{line}</span>)}</p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
