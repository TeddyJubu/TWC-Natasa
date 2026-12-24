// The five constellations as the owner's design prototype has them (2026-12-16, over docs/design-canvas/ CON): their
// words, status and colour field. Nobody is named here: a lead's name comes from the roster, with her consent. No member
// counts here: a chart counts only the roster's members.
type Short = "NB" | "WQ" | "SB" | "UP" | "DT";
/** `name` is what filters, matching and buttons use ("Join North Brooklyn"); `full` is the group's whole name, on its band and in the footer;
 *  `star` is its name in the sky, in its band's index ("Nº1 Pleiades") and the Star dictionary, with `sky`, the dictionary's line about the woman it stands for (the owner's design, 2026-12-22). */
export const CONSTELLATIONS: { short: Short; name: string; full: string; star: string; sky: string; status: string; live: boolean;
  /** All five bands open and take a join (owner, 2026-12-23); a band without this stays shut and says "Coming soon". */ open?: true; field: string; hoods: string;
  /** Neighborhoods that are its own too, though its star chart and map don't draw them; the zip search names them. */ also?: string;
  /** Who leads it when the roster names nobody; none where only the roster can say. */ led?: string;
  /** The seats still open where it isn't live yet: whose, and how many. */ seat?: { role: "Ambassador" | "Programs Lead"; open: number };
  /** Offer the letter's signup ("Get launch news", `/#letter`) to women who live there before it opens. */ news?: true;
  /** A small headline over the body. */ head?: string; body: string }[] = [
  { short: "NB", name: "North Brooklyn", full: "North Brooklyn Women Collective", star: "Pleiades", sky: "The Connector: she opens doors and brings people together.", status: "Live · Founding 50", live: true, open: true, field: "twc-c-band-lime", hoods: "Greenpoint — Williamsburg — Bushwick",
    head: "The women behind the Collective", body: "A constellation of talent, ambition, and local connections. Meet the women shaping our community." },
  { short: "WQ", name: "Western Queens", full: "Western Queens Women’s Collective", star: "Lyra", sky: "The Standout: she knows her worth and says it out loud.", status: "Live", live: true, open: true, field: "twc-c-band-purple", hoods: "Astoria — Long Island City — Hunters Point — Sunnyside — Woodside — Jackson Heights", also: "Elmhurst — East Elmhurst — Forest Hills — Rego Park",
    body: "Sunday coffees in Astoria, headshot days and a growing table of makers, agents and teachers." },
  { short: "SB", name: "Brownstone Brooklyn", full: "Brownstone Brooklyn Women’s Collective", star: "Cassiopeia", sky: "The Leader: she keeps her word and her standards.", status: "Live", live: true, open: true, field: "twc-c-sky",
    hoods: "DUMBO — Brooklyn Heights — Fort Greene — Clinton Hill — Cobble Hill — Boerum Hill — Prospect Heights — Carroll Gardens — Park Slope — Red Hook",
    led: "Ambassador onboarding", seat: { role: "Ambassador", open: 2 }, body: "Ten neighborhoods from DUMBO to Red Hook, and the women who live and work there." },
  { short: "UP", name: "Uptown Manhattan", full: "Uptown Manhattan Women’s Collective", star: "Andromeda", sky: "The Visionary: she sees what is possible and is brave enough to start.", status: "Live", live: true, open: true, field: "twc-c-band-butter", hoods: "Lincoln Square — Upper West Side — Central Park West / West 80s–90s — Carnegie Hill — Upper East Side",
    led: "Its own ambassador · Programs lead seat open", seat: { role: "Programs Lead", open: 1 }, body: "Led by its own ambassador. The first Uptown events are being planned now." },
  { short: "DT", name: "Downtown Manhattan", full: "Downtown Manhattan Women’s Collective", star: "Vega", sky: "The Guide: she shares what she knows and brings others up with her.", status: "Live", live: true, open: true, field: "twc-c-band-red", hoods: "West Village — Greenwich Village — SoHo — Hudson Square — Tribeca",
    led: "Its own ambassador · Programs lead seat open", seat: { role: "Programs Lead", open: 1 }, body: "Led by its own ambassador. The first Downtown events are being planned now." },
];
