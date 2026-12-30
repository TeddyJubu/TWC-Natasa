// Showcase only: fictional data for the members' shared spaces on /components — the feed, the weekly question, her
// market and her Guestbook on /account, the directory's map. No real member, no real address; portraits are the stock
// ones in ./assets.
import type { FeedAuthor, FeedPost } from "@/features/feed/queries";
import type { OwnGuestbook } from "@/features/guestbook/types";
import { CHANNELS } from "@/features/rooms/channels";
import type { Room, Rooms } from "@/features/rooms/queries";
import type { OwnMarket } from "@/features/market/market";
import type { WeeklyQuestion } from "@/features/weekly/weekly";
import type { MapPin } from "@/features/directory/DirectoryMap";
import amara from "./assets/member-amara.jpg";
import claire from "./assets/member-claire.jpg";
import elena from "./assets/member-elena.jpg";
import layla from "./assets/member-layla.jpg";
import naomi from "./assets/member-naomi.jpg";
import priya from "./assets/member-priya.jpg";

// Fixed times, like the other fixtures: one clock read would differ between the server's render and the browser's.
const BASE = Date.parse("2026-12-15T15:00:00Z");
const hoursAgo = (h: number) => new Date(BASE - h * 3_600_000).toISOString();

const ines: FeedAuthor = { name: "Ines Moreau", line: "Ceramicist, Moreau Studio", area: "Western Queens", image: amara, slug: "ines-moreau-31" };
const marisol: FeedAuthor = { name: "Marisol Vega", line: "Florist, Vega Florals", area: "Western Queens", image: elena, slug: "marisol-vega-14" };
const priyaS: FeedAuthor = { name: "Priya Shah", line: "Bookkeeper", area: "Western Queens", image: priya, slug: "priya-shah-22" };
const odette: FeedAuthor = { name: "Odette Lane", line: "", area: "North Brooklyn" };

const post = (p: Partial<FeedPost> & Pick<FeedPost, "id" | "body" | "author">): FeedPost => ({
  kind: "update", createdAt: hoursAgo(3), photos: [], replies: [], canDelete: false, loves: 0, loved: false, lovedBy: [], reposts: 0, reposted: false, saved: false, mine: false, audience: "area", ...p,
});

/** One post in each state a member meets: words only, liked, with photos (one to four), with a folded thread, her own (she may
 *  delete it), an ask, an article, a photo that didn't come, and a Guest's read-only view. */
export const feedPosts = {
  words: post({ id: "p1", body: "Our spring market is on! Thirty tables, two floors, and the best coffee in Astoria. Come say hi.", author: ines, loves: 3, lovedBy: ["Priya Shah", "Marisol Vega"] }),
  loved: post({ id: "p2", kind: "ask", body: "Does anyone know a sign painter who works on glass? Our shop window needs a refresh before the holidays.", author: marisol, loves: 5, loved: true, lovedBy: ["Ines Moreau"] }),
  onePhoto: post({ id: "p3", body: "The first firing of the season came out of the kiln this morning.", author: ines, photos: [{ url: amara, alt: "Ines in her studio, holding a freshly glazed bowl" }], loves: 8 }),
  twoPhotos: post({ id: "p4", kind: "offer", body: "Two free portrait sessions for members who just opened a shop.", author: priyaS, photos: [{ url: claire, alt: "" }, { url: layla, alt: "A portrait by the studio window" }] }),
  fourPhotos: post({ id: "p5", kind: "gathering", body: "Thank you to everyone who came to supper club!", author: marisol, photos: [{ url: elena, alt: "" }, { url: naomi, alt: "" }, { url: priya, alt: "" }, { url: amara, alt: "" }], loves: 12 }),
  thread: post({
    id: "p6", kind: "ask", body: "Looking for a bookkeeper who understands small studios. Recommendations?", author: odette, loves: 1,
    replies: [
      { id: "r1", author: priyaS, body: "I’d be glad to help, send me a note!", createdAt: hoursAgo(2), canDelete: false, loves: 0, loved: false },
      { id: "r2", author: ines, body: "Priya did my books last year. Can’t recommend her enough.", createdAt: hoursAgo(1.5), canDelete: true, loves: 0, loved: false },
      { id: "r3", author: marisol, body: "Seconding Priya.", createdAt: hoursAgo(1), canDelete: false, loves: 0, loved: false },
    ],
  }),
  own: post({ id: "p7", body: "Kiln is free on Thursday evenings if anyone needs it.", author: ines, canDelete: true, createdAt: hoursAgo(26) }),
  article: post({ id: "p8", body: "", author: priyaS, article: { slug: "what-a-pop-up-taught-me", title: "What a pop-up taught me about pricing", excerpt: "Three weekends, one folding table, and the number I should have charged from the start." } }),
  tagged: post({ id: "p10", body: "Thank you @Priya Shah for the numbers. Stalls are open at https://example.com/market #SpringMarket", author: ines, mentions: [{ name: "Priya Shah", slug: "priya-shah-31" }], loves: 6, reposts: 2, reposted: true, saved: true, edited: true }),
  reposted: post({ id: "p11", kind: "offer", body: "Two chairs free in our studio on Fridays.", author: marisol, reposts: 1, repostedBy: { name: "Odette Lane" } }),
  quoting: post({ id: "p12", body: "This is how I found my studio mate.", author: priyaS, quote: { id: "p11", kind: "offer", body: "Two chairs free in our studio on Fridays.", createdAt: hoursAgo(20), author: marisol, photos: [] } }),
  quoteGone: post({ id: "p13", body: "Still thinking about this one.", author: odette, quote: null }),
  poll: post({ id: "p14", kind: "ask", body: "When should the next supper club be?", author: ines, poll: { choices: ["Thursday", "Friday", "Sunday"], closes: hoursAgo(-30), closed: false, total: 12, voted: null } }),
  pollVoted: post({ id: "p15", kind: "ask", body: "When should the next supper club be?", author: ines, poll: { choices: ["Thursday", "Friday", "Sunday"], closes: hoursAgo(-30), closed: false, total: 13, voted: 1, votes: [4, 7, 2] } }),
  pollClosed: post({ id: "p16", body: "Which poster?", author: marisol, poll: { choices: ["The blue one", "The one with the oranges"], closes: hoursAgo(5), closed: true, total: 0, voted: null, votes: [0, 0] } }),
  reported: post({ id: "p17", body: "LAST CHANCE to join my course!!", author: marisol, canDelete: true, reports: { count: 2, reasons: ["A cold sales pitch or spam"] } }),
  brokenPhoto: post({ id: "p9", body: "Window display, finished at last.", author: marisol, photos: [{ url: "/media/feed/missing.jpg", alt: "The finished shop window, full of dried flowers" }] }),
} satisfies Record<string, FeedPost>;

const answers: WeeklyQuestion["answers"] = [
  { slug: "marisol-vega-14", name: "Marisol Vega", area: "Western Queens", image: elena, answer: "Fresh bread from the corner bakery", answeredAt: hoursAgo(4), removable: false },
  { slug: "priya-shah-22", name: "Priya Shah", area: "Western Queens", image: priya, answer: "A long walk along the water", answeredAt: hoursAgo(9), removable: false },
];
const week: Omit<WeeklyQuestion, "choices" | "mine" | "canAnswer" | "answers"> = {
  week: "2026-12-14", question: "What makes a Saturday morning perfect?", tab: "fun", revision: "r1", listed: true,
};
/** This week's question as she meets it: a short answer to give, one she gave, the admin's choices, and the Guest tier's. */
export const weeklyQuestions = {
  open: { ...week, choices: [], mine: null, canAnswer: true, answers },
  answered: { ...week, choices: [], mine: "Pancakes and the crossword", canAnswer: true, answers },
  choices: { ...week, question: "Coffee or tea?", choices: ["Coffee", "Tea", "Both", "Neither"], mine: "Coffee", canAnswer: true, answers: [] },
  guest: { ...week, choices: [], mine: null, canAnswer: false, answers },
  admin: { ...week, choices: [], mine: null, canAnswer: true, answers: answers.map((a) => ({ ...a, removable: true })) },
} satisfies Record<string, WeeklyQuestion>;

/** The chat rooms: a Member's own constellation and a Business member's five, then a room with talk in it and a quiet one. */
const conRooms = { con: { id: "wq", name: "Western Queens" }, neighborhood: "Astoria", online: true, cons: [{ id: "wq", name: "Western Queens" }], channels: CHANNELS.map((c) => ({ ...c, ...("private" in c && { joined: false }) })) } satisfies Rooms;
export const chatRooms = {
  member: conRooms,
  business: { ...conRooms, cons: [{ id: "nb", name: "North Brooklyn" }, { id: "wq", name: "Western Queens" }, { id: "sb", name: "Brownstone Brooklyn" }, { id: "uptown", name: "Uptown Manhattan" }, { id: "downtown", name: "Downtown Manhattan" }] },
  inMoms: { ...conRooms, channels: conRooms.channels.map((c) => (c.id === "moms" ? { ...c, joined: true } : c)) },
} satisfies Record<string, Rooms>;
export const chatRoom = {
  busy: {
    seen: "", earlier: true, more: 4, online: 3,
    messages: [
      { id: 1, author: ines, body: "Morning! The kiln is warm until four if anyone has greenware.", createdAt: hoursAgo(5), canDelete: false },
      { id: 2, author: priyaS, body: "Bringing two bowls over at noon.", createdAt: hoursAgo(4), canDelete: false },
      { id: 3, author: { name: "Ada Example", line: "", area: "Western Queens" }, body: "Saving you both a coffee.", createdAt: hoursAgo(1), canDelete: true },
    ],
    people: [
      { name: "Ada Example", online: true, me: true }, { name: ines.name, slug: ines.slug, online: true }, { name: priyaS.name, slug: priyaS.slug, online: true },
      { name: marisol.name, slug: marisol.slug, online: false }, { name: "Noor Haddad", online: false },
    ],
  },
  quiet: { seen: "", earlier: false, more: 0, online: 0, messages: [], people: [] },
} satisfies Record<string, Room>;

/** Her market on /account: a listing of each kind she may keep, and an empty one. */
export const ownMarkets = {
  full: {
    visibility: "members", limit: 6, offers: true, items: [
      { id: 1, kind: "sell", title: "Hand-thrown mugs", details: "Six left from the winter run.", price: "$28 each" },
      { id: 2, kind: "give", title: "Shipping boxes, 20 medium", details: "Pick up in Astoria." },
      { id: 3, kind: "offer", title: "15% off a first workshop", endsOn: "2026-12-31" },
    ],
  },
  empty: { visibility: "everyone", limit: 6, offers: false, items: [] },
} satisfies Record<string, OwnMarket>;

const note = (id: number, body: string, name: string, slug?: string) => ({ id, body, at: hoursAgo(24 * id), writer: { name, ...(slug ? { slug } : {}) } });
/** Her Guestbook on /account: notes waiting, shown and declined, and one she left; and before anyone has written. */
export const ownGuestbooks = {
  full: {
    visibility: "members", open: true,
    pending: [note(1, "Thank you for the introduction to the florist! The arrangement for my opening was perfect.", "Marisol Vega", "marisol-vega-14")],
    approved: [note(3, "Her studio is the warmest room in Astoria.", "Priya Shah", "priya-shah-22")],
    declined: [note(6, "Buy my course!", "Odette Lane")],
    written: [{ id: 9, body: "Your bread got me through the move.", at: hoursAgo(240), to: "Priya Shah", shown: true }],
  },
  empty: { visibility: "members", open: true, pending: [], approved: [], declined: [], written: [] },
} satisfies Record<string, OwnGuestbook>;

/** Stars for the map: placed at neighborhood spots from the drawing, never an address. */
export const mapPins: MapPin[] = [
  { key: "a", name: "Ines Moreau", hood: "Astoria", con: "wq", caption: "Ceramicist" },
  { key: "b", name: "Simone Brooks", hood: "Astoria", con: "wq", caption: "Architect", business: true },
  { key: "c", name: "Marisol Vega", hood: "Sunnyside", con: "wq", caption: "Florist" },
  { key: "d", name: "Priya Shah", hood: "Long Island City", con: "wq", caption: "Bookkeeper" },
  { key: "e", name: "Odette Lane", hood: "Greenpoint", con: "nb", caption: "" },
  { key: "f", name: "Naomi Park", hood: "Williamsburg", con: "nb", caption: "Photographer" },
];
