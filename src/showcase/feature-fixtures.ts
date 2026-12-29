// Showcase only: fictional data for the member features' specimens on /components (no real member, no real address).
import type { ArticleSummary } from "@/features/articles/format";
import type { EventAccess } from "@/features/cal/types";
import type { GuestbookView } from "@/features/guestbook/types";
import type { MarketTab } from "@/features/market/market";
import type { OwnLexicon } from "@/features/lexicon/prompts";
import type { Profile } from "@/features/members/queries";
import type { Seed } from "./Seeded";

const notes = [
  { id: 1, body: "Ines walked me through my first pop-up and stayed until the last box was packed. A true neighbor.", at: "2026-11-28T15:00:00Z", writer: { name: "Marisol Vega", slug: "marisol-vega-14" } },
  { id: 2, body: "Her studio is the warmest room in Astoria.", at: "2026-11-12T15:00:00Z", writer: { name: "Priya Shah" } },
];
/** The Guestbook tab for each reader: a member who may write, one whose own note waits, an admin, and an empty one. */
export const guestbookViews: Record<"reader" | "pending" | "admin" | "empty", GuestbookView> = {
  reader: { notes, canWrite: true, canRemove: false, own: false },
  pending: { notes, mine: { id: 3, body: "Thank you for the introduction to the florist!", shown: false }, canWrite: false, canRemove: false, own: false },
  admin: { notes, canWrite: false, canRemove: true, own: false },
  empty: { notes: [], canWrite: true, canRemove: false, own: false },
};

/** The My market tab: one listing of each kind and an ended offer; as an admin sees it; and her own, empty (the server
 *  sends another reader no tab at all when nothing is listed). */
export const marketTabs: Record<"full" | "admin" | "empty", MarketTab> = {
  full: { name: "Ines", own: false, admin: false, items: [
    { id: 1, kind: "sell", title: "Hand-thrown mugs", details: "Six left from the winter run.", price: "$28 each" },
    { id: 2, kind: "swap", title: "Ring light for a tripod" },
    { id: 3, kind: "give", title: "Shipping boxes, 20 medium", details: "Pick up in Astoria." },
    { id: 4, kind: "offer", title: "15% off a first portrait session", endsOn: "2026-12-31" },
    { id: 5, kind: "offer", title: "Free consult in November", endsOn: "2026-11-30", expired: true },
  ] },
  admin: { name: "Ines", own: false, admin: true, items: [{ id: 1, kind: "sell", title: "Hand-thrown mugs", price: "$28 each" }] },
  empty: { name: "Ines", own: true, admin: false, items: [] },
};

/** The Articles tab: two published articles. */
export const memberArticles: ArticleSummary[] = [
  { id: "a1", slug: "what-a-pop-up-taught-me", title: "What a pop-up taught me about pricing", excerpt: "Three weekends, one folding table, and the number I should have charged from the start.", publishedAt: "2026-11-20T15:00:00Z", status: "published", audience: "members" },
  { id: "a2", slug: "the-astoria-supper-list", title: "The Astoria supper list", excerpt: "Where the constellation eats after a long week.", publishedAt: "2026-10-02T15:00:00Z", status: "published", audience: "members" },
];

/** Introduce me: the members she may be introduced to. */
export const introductionChoices = [
  { catalogueNumber: 14, name: "Marisol Vega", business: "Vega Florals" },
  { catalogueNumber: 22, name: "Priya Shah", business: "Shah & Co." },
];

/** The welcome after approval: her profile, her Lexicon so far (one ★ prompt answered), and no events yet. */
export const welcomeProfile: Profile = {
  id: "showcase", full_name: "Ines Moreau", role_title: "Ceramicist", business: "Moreau Studio", neighborhood: "Astoria",
  specialty: "", bio: "", looking_for: "", website: "", avatar_path: null, business_logo_url: null, cover_path: null, directory_visible: false,
  public_profile: false, directory_public: false, status: "approved", catalogue_number: 31, member_since: "2026-12-01T12:00:00Z", card_color: "mustard", tier: "member",
  founding: false, ambassador: false, currently: "", created_at: "", updated_at: "",
};
export const welcomeLexicon: OwnLexicon = {
  answers: {}, visibility: { story: "members", business: "everyone", looking: "members", favorites: "members", fun: "members", month: "members", articles: "everyone" },
  cardPrompts: [], currently: "", tier: "member", founding: false, ambassador: false,
  star: { points: { cover: true, story: false, business: false, favorites: false, looking: false }, lit: 1, full: false },
};

/** Each specimen's seeded reads, by the query keys the components use. */
export const featureSeeds = (slug: string): Seed[] => [
  [["guestbook", "profile", `${slug}-reader`], guestbookViews.reader],
  [["guestbook", "profile", `${slug}-pending`], guestbookViews.pending],
  [["guestbook", "profile", `${slug}-admin`], guestbookViews.admin],
  [["guestbook", "profile", `${slug}-empty`], guestbookViews.empty],
  [["market", "tab", `${slug}-full`], marketTabs.full],
  [["market", "tab", `${slug}-admin`], marketTabs.admin],
  [["market", "tab", `${slug}-empty`], marketTabs.empty],
  [["articles", "member", `${slug}-full`], memberArticles],
  [["articles", "member", `${slug}-empty`], []],
  [["introduction-choices", 31], introductionChoices],
  [["lexicon", "own", "showcase"], welcomeLexicon],
  [["cal", "events", { tab: "upcoming", take: 6 }], { events: [], total: 0, categories: [], host: null }],
];

/** Who it's for, in each access kind (the title and place name the constellation, as an event's do). */
export const accessKinds: { label: string; access: EventAccess; visitor: boolean }[] = [
  { label: "members · as a member", access: { kind: "members", memberPrice: null, guestPrice: null }, visitor: false },
  { label: "members · as a visitor", access: { kind: "members", memberPrice: null, guestPrice: null }, visitor: true },
  { label: "guests", access: { kind: "guests", memberPrice: null, guestPrice: null }, visitor: true },
  { label: "ticketed", access: { kind: "ticketed", memberPrice: "$25", guestPrice: "$40" }, visitor: true },
  { label: "ticketed · paid at the door", access: { kind: "ticketed", memberPrice: "$25", guestPrice: "$40", atDoor: true }, visitor: true },
];
