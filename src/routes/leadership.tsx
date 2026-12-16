import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { rosterQuery, type Roster } from "@/features/roster/queries";
import { CONSTELLATIONS } from "@/app/canvas/constellations";
import founderPortrait from "@/assets/photography/home/natasa-founder.webp";
import { ButtonLink, FilterPills, Img } from "@/ui";

const TITLE = "Leadership — The Women’s Collective";
const DESCRIPTION = "Every constellation is led by two or three women from the neighborhood. A citywide Advisory Council helps shape where we go next.";
const LEDE = `${DESCRIPTION} Leadership seats are open to women who have been Business members for at least one year.`;

export const Route = createFileRoute("/leadership")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: LeadershipPage,
});

/** `held`: taken by someone who hasn't agreed to be named publicly. `photo`: the founder's own portrait, only beside her name. */
type Seat = { name?: string; role: string; note?: string; held?: boolean; photo?: string };
type Group = { title: string; note?: string; people: Seat[] };
const OPEN = (role: string): Seat => ({ role });

/** The teams' titles: each constellation's full name as the owner's prototype writes it (2026-12-16).
 *  Kept here only until `full` lands in src/app/canvas/constellations.ts (another branch adds it): read it from there at the merge. */
const FULL = {
  nb: "North Brooklyn Women Collective", wq: "Western Queens Women’s Collective", sb: "Brownstone Brooklyn Women’s Collective",
  uptown: "Uptown Manhattan Women’s Collective", downtown: "Downtown Manhattan Women’s Collective",
} as const;

/** The canvas's teams. Every name comes from the roster (its leads and its founder, with their consent), never from
 *  this public repo; a seat nobody holds is the canvas's open seat. */
function groups(roster: Roster | undefined): Record<string, Group> {
  const founders = roster?.members.filter((m) => m.founder) ?? [];
  const isFounder = (n: string) => founders.some((f) => f.name === n);
  /** `taken`: someone leads there, so without her name the seat is held, never offered. */
  const lead = (key: keyof Roster["leads"], { taken, fallback }: { taken?: boolean; fallback?: string } = {}): Seat => {
    const name = roster?.leads[key], role = "Constellation Lead";
    if (name) return isFounder(name) ? { name, role, note: "Founder", photo: founderPortrait } : { name, role, note: "Ambassador" };
    if (name === "" || taken) return { role, held: true };
    return fallback ? { name: fallback, role } : OPEN(role);
  };
  return {
    founder: { title: "Founder", people: roster && !founders.length ? [{ role: "Founder & CEO", held: true }]
      : founders.map((f) => ({ name: f.name, role: "Founder & CEO", photo: founderPortrait, note: CONSTELLATIONS.find((c) => c.short === f.constellation)?.name })) },
    council: { title: "Advisory Council", note: "Five to seven experienced women who advise the founder on programs, partners and growth. They give advice; the founder decides. One-year term.",
      people: [OPEN("Council Chair"), OPEN("Council member"), OPEN("Council member"), OPEN("Council member")] },
    nb: { title: FULL.nb, people: [lead("NB"), OPEN("Programs Lead"), OPEN("Welcome Lead")] },
    wq: { title: FULL.wq, people: [lead("WQ"), OPEN("Programs Lead"), OPEN("Welcome Lead")] },
    sb: { title: FULL.sb, people: [lead("SB", { fallback: "Ambassador onboarding" }), OPEN("Programs Lead")] },
    uptown: { title: FULL.uptown, people: [lead("UP", { taken: true }), OPEN("Programs Lead")] },
    downtown: { title: FULL.downtown, people: [lead("DT", { taken: true }), OPEN("Programs Lead")] },
    emeritus: { title: "Emeritus Council", note: "Past leaders who stay connected, mentor new leads and are honored at the Awards.", people: [OPEN("Emeritus")] },
    awards: { title: "Awards Committee", note: "Selects one woman per constellation for the Collective Awards each autumn.", people: [OPEN("Committee Chair"), OPEN("Committee member")] },
  };
}

// The canvas's portrait fields, chosen from the name so a person keeps her colour.
// Plain fills: the canvas grains its colour cards, not its portraits.
const FIELDS = ["bg-sb-tomato", "bg-sb-sky", "bg-sb-blush", "bg-sb-butter", "bg-sb-lime", "bg-sb-khaki", "bg-sb-lilac", "bg-sb-band-butter", "bg-sb-band-lime"];
const fieldOf = (n: string) => FIELDS[[...n].reduce((a, c) => a + c.charCodeAt(0), 0) % FIELDS.length];
const initials = (n: string) => n.split(" ").map((w) => w[0]).join("").slice(0, 2);

/** The design canvas's leadership page: the page head, then one team at a time, picked from "Meet the team". */
function LeadershipPage() {
  const roster = useQuery(rosterQuery).data;
  const all = groups(roster);
  const [key, setKey] = React.useState("founder");
  const g = all[key];
  // Below 1100px the team list sits under the portraits: a pick whose team starts above the screen, or under the sticky
  // header (the page's scroll-padding, --twc-header-h), brings it into view, so she lands on its heading instead of
  // mid-list (PUB-5). Beside the list (the canvas at desktop) nothing moves.
  const team = React.useRef<HTMLDivElement>(null);
  const pick = (k: string) => {
    setKey(k);
    requestAnimationFrame(() => {
      const box = team.current;
      const clear = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      if (!box || !window.matchMedia?.("(max-width: 1100px)").matches || box.getBoundingClientRect().top >= clear) return;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      box.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    });
  };
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="min-w-0">
            <span className="twc-eyebrow">About us</span>
            <h1 className="twc-display">The women who <i>lead</i></h1>
            <p className="twc-lede">{LEDE}</p>
          </div>
        </section>
        <section className="twc-sec pt-10">
          <div className="twc-lead">
            <div ref={team} aria-live="polite" className="scroll-mt-4">
              <h2 className="twc-h3">{g.title}</h2>
              {g.note && <p className="twc-lede mt-2">{g.note}</p>}
              <div className="twc-ports">
                {g.people.map((p, i) => {
                  const open = !p.held && (!p.name || p.name.startsWith("Ambassador "));
                  return (
                    <figure key={`${p.role}-${i}`} className="twc-port">
                      <div className={cn("twc-port__ph", p.photo && "overflow-hidden", open || !p.name ? "bg-sb-cream" : fieldOf(p.name))} aria-hidden="true">{p.photo ? <Img src={p.photo} alt="" className="size-full object-cover" fallback={initials(p.name!)} /> : open ? "+" : p.name ? initials(p.name) : "✦"}</div>
                      <figcaption className="twc-port__cap">{p.role}{p.note && ` · ${p.note}`}</figcaption>
                      <h3>{p.name ?? (p.held ? "Name kept private" : "Open seat")}</h3>
                      {open && <ButtonLink to="/contact" search={{ seat: `${p.role}, ${g.title}` }} variant="outline" size="caps" className="mt-2.5 self-start">Apply for this seat</ButtonLink>}
                    </figure>
                  );
                })}
              </div>
            </div>
            <nav aria-label="Meet the team">
              <span className="twc-eyebrow">Meet the team</span>
              <FilterPills label="Teams" look="list" className="mt-2.5" value={key} onChange={pick} options={Object.entries(all).map(([value, team]) => ({ value, label: team.title }))} />
            </nav>
          </div>
        </section>
      </main>
      <AppFooter />
    </AppPage>
  );
}
