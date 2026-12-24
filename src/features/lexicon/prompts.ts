// The Lexicon's prompt catalogue (Nataša's spec §3, §4): every prompt a member can answer, the profile tab it belongs
// to, its question and the shape of its stored answer. Client-safe: the editor on /account, the profile and the
// server all read this one list. Answers are structured so "You both" and "Me too" match them deterministically
// (normalise.ts), never with AI.

import type { PortfolioPhoto } from "@/features/portfolio/portfolio";

export type Tier = "guest" | "member" | "business" | "nonprofit";
export const TIERS: readonly Tier[] = ["guest", "member", "business", "nonprofit"];

/** Who may read a tab. "everyone" is read as "members" while the server's switch is off (lexicon.server.ts). */
export type Visibility = "everyone" | "members" | "constellation" | "hidden";
export const VISIBILITIES: readonly Visibility[] = ["everyone", "members", "constellation", "hidden"];
export const VISIBILITY_LABELS: Record<Visibility, string> = {
  everyone: "Everyone",
  members: "All members",
  constellation: "My constellation only",
  hidden: "Hidden",
};

export type TabId = "story" | "business" | "looking" | "favorites" | "fun" | "month" | "articles";
export type ConId = "nb" | "wq" | "sb" | "uptown" | "downtown";

export const TABS: readonly { id: TabId; label: string; defaultVisibility: Visibility }[] = [
  { id: "story", label: "My story", defaultVisibility: "members" },
  { id: "business", label: "My business", defaultVisibility: "everyone" },
  { id: "looking", label: "Looking for", defaultVisibility: "members" },
  { id: "favorites", label: "Favorites", defaultVisibility: "members" },
  { id: "fun", label: "Just for fun", defaultVisibility: "members" },
  { id: "month", label: "This month", defaultVisibility: "members" },
  // Her articles (the articles feature) and her socials below; spec §3: Everyone.
  { id: "articles", label: "Articles and socials", defaultVisibility: "everyone" },
];
export const TAB_IDS: readonly TabId[] = TABS.map((t) => t.id);
export const tabLabel = (id: TabId) => TABS.find((t) => t.id === id)!.label;

export type Place = { place: string; country?: string };
export type Choice = "coffee" | "tea" | "both" | "neither";
export const CHOICES: Record<Choice, string> = { coffee: "Coffee", tea: "Tea", both: "Both", neither: "Neither" };

/** A stored answer: one shape per prompt kind. */
export type AnswerValue =
  | ({ kind: "place" } & Place)
  | { kind: "places"; places: Place[] }
  | { kind: "name"; name: string }
  | { kind: "title"; title: string; by?: string }
  | { kind: "line"; text: string }
  | { kind: "story"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "promotion"; text: string; ends?: string }
  | { kind: "choice"; choice: Choice }
  | { kind: "link"; url: string };
export type AnswerKind = AnswerValue["kind"];

export type PromptId =
  | "live_now" | "grew_up" | "lived_elsewhere" | "school" | "first_job" | "business_story" | "friends_word"
  | "what_i_do" | "services" | "promotion" | "project" | "can_help" | "instagram" | "linkedin"
  | "looking_for" | "community_question"
  | "spot" | "book" | "screen" | "podcast" | "song" | "dream_trip" | "motto"
  | "coffee_or_tea" | "best_advice" | "want_to_learn" | "hidden_talent" | "recharge";

export type Prompt = {
  tab: TabId; label: string; kind: AnswerKind;
  /** Her answer's short lead on the card's back (spec §2: "Grew up in Belgrade", "Reading …", "Best coffee: Ovenly"). */
  card: string;
  /** ★: one of the five asked at sign-up (the fifth is the cover: headshot, name, profession, neighborhood). */
  required?: true;
  /** A favorite with a "Me too" button. */
  meToo?: true;
  /** Completes "You both …" when two members share it; absent = never matched (free text). */
  both?: (shared: string) => string;
  placeholder?: string;
};

export const PROMPTS: Record<PromptId, Prompt> = {
  live_now: { tab: "story", card: "Lives in", label: "Where do you live now?", kind: "place", required: true, both: (s) => `live in ${s}`, placeholder: "e.g. Astoria" },
  grew_up: { tab: "story", card: "Grew up in", label: "Where did you grow up?", kind: "place", both: (s) => `grew up in ${s}`, placeholder: "e.g. Belgrade" },
  lived_elsewhere: { tab: "story", card: "Has lived in", label: "Where else have you lived?", kind: "places", both: (s) => `have lived in ${s}` },
  school: { tab: "story", card: "Studied", label: "School or what you studied", kind: "name", both: (s) => `studied at ${s}` },
  first_job: { tab: "story", card: "First job", label: "Your first job", kind: "line" },
  business_story: { tab: "story", card: "How it started", label: "How your business started, in 3 sentences", kind: "story" },
  friends_word: { tab: "story", card: "Friends call her", label: "The word your friends use for you", kind: "name" },
  what_i_do: { tab: "business", card: "Does", label: "What do you do, in one line?", kind: "line", required: true },
  services: { tab: "business", card: "Offers", label: "Services or products", kind: "list" },
  promotion: { tab: "business", card: "Now", label: "Your current promotion", kind: "promotion" },
  project: { tab: "business", card: "Working on", label: "A project you’re working on", kind: "line" },
  can_help: { tab: "business", card: "Can help with", label: "“I can help with…”", kind: "list" },
  // Her socials (spec §3 "Articles and socials"): an https link each, read with that tab's visibility and shown on it,
  // never on the card.
  instagram: { tab: "articles", card: "Instagram", label: "Instagram", kind: "link", placeholder: "https://www.instagram.com/…" },
  linkedin: { tab: "articles", card: "LinkedIn", label: "LinkedIn", kind: "link", placeholder: "https://www.linkedin.com/in/…" },
  looking_for: { tab: "looking", card: "Looking for", label: "What are you looking for right now?", kind: "line", required: true },
  community_question: { tab: "looking", card: "Asking", label: "A question you’re asking the community", kind: "line" },
  spot: { tab: "favorites", card: "Favorite spot", label: "Your favorite neighborhood spot", kind: "name", required: true, meToo: true, both: (s) => `love ${s}`, placeholder: "e.g. Café Grumpy" },
  book: { tab: "favorites", card: "Reading", label: "Book on your nightstand", kind: "title", meToo: true, both: (s) => `are reading ${s}` },
  screen: { tab: "favorites", card: "Loves watching", label: "Movie or series you love", kind: "title", meToo: true, both: (s) => `love ${s}` },
  podcast: { tab: "favorites", card: "Listens to", label: "Podcast", kind: "title", meToo: true, both: (s) => `listen to ${s}` },
  song: { tab: "favorites", card: "On repeat", label: "Song on repeat", kind: "title", meToo: true, both: (s) => `have ${s} on repeat` },
  dream_trip: { tab: "favorites", card: "Dream trip", label: "Dream trip", kind: "place", meToo: true, both: (s) => `dream of ${s}` },
  motto: { tab: "favorites", card: "Motto", label: "Your motto", kind: "line", meToo: true },
  coffee_or_tea: { tab: "fun", card: "Coffee or tea", label: "Morning coffee or tea?", kind: "choice" },
  best_advice: { tab: "fun", card: "Best advice", label: "Best advice you’ve been given", kind: "line" },
  want_to_learn: { tab: "fun", card: "Wants to learn", label: "Something you’d love to learn", kind: "name", both: (s) => `want to learn ${s}` },
  hidden_talent: { tab: "fun", card: "Hidden talent", label: "Your hidden talent", kind: "name" },
  recharge: { tab: "fun", card: "Recharges with", label: "How you recharge", kind: "name", both: (s) => `recharge with ${s}` },
};

/** Catalogue order: tab by tab, ★ prompts first within each. */
export const PROMPT_ORDER: readonly PromptId[] = TAB_IDS.flatMap((tab) => {
  const ids = (Object.keys(PROMPTS) as PromptId[]).filter((id) => PROMPTS[id].tab === tab);
  return [...ids.filter((id) => PROMPTS[id].required), ...ids.filter((id) => !PROMPTS[id].required)];
});
export const REQUIRED_PROMPTS: readonly PromptId[] = PROMPT_ORDER.filter((id) => PROMPTS[id].required);
export const isPromptId = (v: unknown): v is PromptId => typeof v === "string" && Object.hasOwn(PROMPTS, v);

/** Limits, checked by the server (lexicon.server.ts) and offered by the editor. */
export const LIMITS = { short: 80, line: 160, story: 600, items: 6, item: 60, places: 5, currently: 80, cardAnswers: 3, url: 200 } as const;

const placeText = (p: Place) => [p.place, p.country].filter(Boolean).join(", ");

/** One answer as a line of text, as a reader sees it. */
export function answerText(v: AnswerValue): string {
  switch (v.kind) {
    case "place": return placeText(v);
    case "places": return v.places.map(placeText).join(" · ");
    case "name": return v.name;
    case "title": return v.by ? `${v.title}, ${v.by}` : v.title;
    case "line": case "story": return v.text;
    case "list": return v.items.join(" · ");
    case "promotion": return v.text;
    case "choice": return CHOICES[v.choice];
    case "link": return v.url;
  }
}

/** A social link on her profile: the prompt it answers, its label and the https address. */
export type SocialLink = { prompt: PromptId; label: string; url: string };

// ---------- Read models (lexicon.server.ts builds them; T-C renders them) ----------

/** One answer as a reader gets it; `text` is display-ready. */
export type AnswerView = {
  prompt: PromptId; tab: TabId; label: string; text: string; value: AnswerValue;
  /** Favorites only: other listed members the viewer may see who share it, and whether the viewer does. */
  meToo?: { count: number; you: boolean };
};

export type StarPoint = "cover" | "story" | "business" | "favorites" | "looking";
export const STAR_POINTS: readonly StarPoint[] = ["cover", "story", "business", "favorites", "looking"];
export type ProfileStar = { points: Record<StarPoint, boolean>; lit: number; full: boolean };

export type LexiconCard = {
  /** "catalogue-12": never the account id. */
  key: string;
  catalogueNumber: number;
  slug: string;
  name: string; role: string; business: string;
  neighborhood: string;
  constellation?: ConId;
  image?: string; imageAlt?: string; logo?: string;
  currently?: string;
  tier: Tier; founding: boolean; ambassador: boolean;
  starFull: boolean;
  back: { answers: AnswerView[]; lookingFor?: string; promotion?: string };
  /** The Guest tier's basic card (§8: photo, name, business): no back, no Currently. */
  basic?: true;
  /** The directory's cards only, from here down: her specialty, which the search reads and her dialog shows. */
  specialty?: string;
  /** One line about her work. */
  line?: string;
  /** Her field of work, as the roster has it; none there, none sent. */
  industry?: string;
  website?: string; socials?: SocialLink[];
  /** She founded the Collective (the roster's mark). */
  founder?: true;
  /** She is this week's Monday Highlights pick ("Featured this week"). */
  featured?: true;
};

export type ProfileTab = { id: TabId; label: string; answers: AnswerView[] };
export type YouBoth = { prompt: PromptId; text: string };

/** A part of her page whose readers she chooses: a Lexicon tab, or a section another feature keeps. */
export type SeenPart = TabId | "guestbook" | "market";
export const partLabel = (id: SeenPart) => (id === "guestbook" ? "Guestbook" : id === "market" ? "My market" : tabLabel(id));

export type LexiconProfile = {
  card: LexiconCard;
  own: boolean;
  memberSince?: string;
  /** The wide photo across the top of her page (0082). */
  cover?: string;
  bio?: string; website?: string;
  /** Her socials (Instagram, LinkedIn), when this reader may see Articles and socials; none set, none sent. */
  socials?: SocialLink[];
  /** This reader may see her Articles and socials tab (its visibility, §3). */
  articles?: true;
  star: ProfileStar;
  tabs: ProfileTab[];
  /** Photos of her work, when there are any: the book tapes the first ones in (src/features/portfolio/). */
  photos?: PortfolioPhoto[];
  /** Her own page only: what other members don't get of it, so she is shown the page they see. */
  seen?: { /** Others can open this page at all (the directory switch). */ listed: boolean; hidden: SeenPart[]; /** Shown to her constellation only. */ constellation: SeenPart[] };
  youBoth: YouBoth[] | null;
  /** "You both" in one sentence a model wrote from those facts, when the AI parts are on and it is cached (SYE-94). */
  youBothSummary?: string;
  /** No cached sentence yet: the page may ask for one (`youBothSummaryFn`), showing the facts' line meanwhile. */
  youBothAsk?: true;
  neighbors: LexiconCard[];
};

/** Today in New York, as YYYY-MM-DD: a promotion is shown through its end date. */
export const promotionDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
/** A promotion past its end date: shown to nobody and lights nothing, but kept in her own editor to renew or clear. */
export const promotionEnded = (v: AnswerValue | undefined, day = promotionDay()) => v?.kind === "promotion" && !!v.ends && v.ends < day;

export type OwnLexicon = {
  answers: Partial<Record<PromptId, AnswerValue>>;
  visibility: Record<TabId, Visibility>;
  cardPrompts: PromptId[];
  currently: string;
  tier: Tier; founding: boolean; ambassador: boolean;
  star: ProfileStar;
};

export type LexiconPatch = {
  answers?: Partial<Record<PromptId, AnswerValue | null>>;
  visibility?: Partial<Record<TabId, Visibility>>;
  cardPrompts?: PromptId[];
  currently?: string;
};
