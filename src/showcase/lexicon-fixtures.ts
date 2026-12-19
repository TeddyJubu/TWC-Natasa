// Made-up Lexicon cards and profiles (fictional women, stock portraits) for the /components showcase and the tests:
// every card version and the profile page, in exactly the shapes T-B's read models return. Never real members.
import { PROMPTS, answerText } from "@/features/lexicon/prompts";
import type { AnswerValue, AnswerView, LexiconCard, LexiconProfile, ProfileStar, PromptId } from "@/features/directory/lexicon-shape";
import amara from "./assets/member-amara.jpg";
import simone from "./assets/member-simone.jpg";
import priya from "./assets/member-priya.jpg";
import elena from "./assets/member-elena.jpg";
import naomi from "./assets/member-naomi.jpg";

// Each answer built as T-B's read model builds it: the prompt's own label, tab and value kind, its text from answerText.
const ans = (prompt: PromptId, value: AnswerValue, meToo?: AnswerView["meToo"]): AnswerView =>
  ({ prompt, tab: PROMPTS[prompt].tab, label: PROMPTS[prompt].label, text: answerText(value), value, ...(meToo ? { meToo } : {}) });
const line = (prompt: PromptId, text: string) => ans(prompt, { kind: "line", text });
const name = (prompt: PromptId, n: string, meToo?: AnswerView["meToo"]) => ans(prompt, { kind: "name", name: n }, meToo);
const place = (prompt: PromptId, p: string, country?: string, meToo?: AnswerView["meToo"]) => ans(prompt, { kind: "place", place: p, ...(country ? { country } : {}) }, meToo);
const title = (prompt: PromptId, t: string, by: string | undefined, meToo: AnswerView["meToo"]) => ans(prompt, { kind: "title", title: t, ...(by ? { by } : {}) }, meToo);
const list = (prompt: PromptId, items: string[]) => ans(prompt, { kind: "list", items });

const fullStar: ProfileStar = { points: { cover: true, story: true, business: true, favorites: true, looking: true }, lit: 5, full: true };

export const lexMember: LexiconCard = {
  key: "catalogue-12", catalogueNumber: 12, slug: "amara-singh-12", name: "Amara Singh", role: "Ceramic artist", business: "Soft Earth Studio",
  neighborhood: "Astoria", constellation: "wq", image: amara, imageAlt: "Amara Singh in her sunlit ceramics studio",
  currently: "glazing 40 mugs for the spring market", tier: "member", founding: true, ambassador: false, starFull: false,
  back: {
    answers: [place("grew_up", "Belgrade", "Serbia"), title("book", "Tomorrow, and Tomorrow, and Tomorrow", "Gabrielle Zevin", { count: 4, you: false }), name("spot", "Ovenly, for the salted chocolate cookie")],
    lookingFor: "A shop that wants a small run of hand-thrown tableware",
  },
};

export const lexBusiness: LexiconCard = {
  key: "catalogue-7", catalogueNumber: 7, slug: "simone-brooks-7", name: "Simone Brooks", role: "Architect", business: "Common Ground Architecture",
  neighborhood: "Astoria", constellation: "wq", image: simone, imageAlt: "Simone Brooks in her architecture studio",
  currently: "drawing a rooftop garden for a Steinway St bakery", tier: "business", founding: false, ambassador: false, starFull: true,
  back: {
    answers: [line("first_job", "Scooping gelato on Ditmars"), place("dream_trip", "Hokkaido in winter"), name("friends_word", "Unflappable")],
    lookingFor: "Makers and developers working on community spaces",
    promotion: "Free 30-minute renovation consult through January",
  },
};

export const lexAmbassador: LexiconCard = {
  key: "catalogue-3", catalogueNumber: 3, slug: "priya-raman-3", name: "Priya Raman", role: "Pilates instructor", business: "Studio Lumen",
  neighborhood: "Greenpoint", constellation: "nb", image: priya, imageAlt: "Priya Raman smiling outdoors",
  currently: "teaching sunrise mat classes in McCarren Park", tier: "member", founding: true, ambassador: true, starFull: true,
  back: {
    answers: [ans("coffee_or_tea", { kind: "choice", choice: "tea" }), title("podcast", "How I Built This", undefined, { count: 2, you: true }), line("motto", "Show up, then show up again")],
    lookingFor: "Two more women to co-host our Sunday walks",
  },
};

export const lexNoPhoto: LexiconCard = {
  key: "catalogue-41", catalogueNumber: 41, slug: "thao-nguyen-41", name: "Thao Nguyen", role: "Bookkeeper", business: "",
  neighborhood: "Park Slope", constellation: "sb", tier: "member", founding: false, ambassador: false, starFull: false,
  back: { answers: [line("what_i_do", "I make small-business books feel calm")] },
};

export const lexVisitor: LexiconCard = {
  key: "catalogue-28", catalogueNumber: 28, slug: "elena-petrov-28", name: "Elena Petrov", role: "Florist", business: "Wild Stem",
  neighborhood: "West Village", constellation: "downtown", image: elena, imageAlt: "Elena Petrov with an armful of tulips",
  tier: "member", founding: false, ambassador: false, starFull: false, back: { answers: [] },
};

export const lexUptown: LexiconCard = {
  key: "catalogue-55", catalogueNumber: 55, slug: "naomi-hart-55", name: "Naomi Hart", role: "Children’s book editor", business: "",
  neighborhood: "Upper West Side", constellation: "uptown", image: naomi, imageAlt: "Naomi Hart reading by a window",
  currently: "editing a picture book about subway cats", tier: "nonprofit", founding: false, ambassador: false, starFull: false,
  back: { answers: [line("best_advice", "Read it out loud before you send it")], lookingFor: "Illustrators who love the city" },
};

/** The directory's cards, with what that read alone carries: every badge, the line, industry and links; and one with little. */
export const lexDirectory: LexiconCard[] = [
  { ...lexBusiness, featured: true, specialty: "Small homes, reuse", line: "Homes and neighborhood spaces with an eye for daylight and reuse.", industry: "Real estate & home", website: "https://example.com",
    socials: [{ prompt: "instagram", label: "Instagram", url: "https://www.instagram.com/example" }] },
  { ...lexAmbassador, founder: true, line: "Mat classes for every body, most mornings before eight.", industry: "Health & wellness" },
  { ...lexMember, line: "Hand-thrown tableware in small batches.", industry: "Makers & retail" },
  lexNoPhoto,
];

/** Another member's full page, seen by a member who shares two things with her. */
export const lexProfile: LexiconProfile = {
  card: lexBusiness, own: false, memberSince: "2026-03-14T00:00:00Z",
  bio: "Simone designs homes and neighborhood spaces with an eye for daylight, reuse and materials that last.",
  website: "https://example.com", star: fullStar, articles: true,
  socials: [{ prompt: "instagram", label: "Instagram", url: "https://www.instagram.com/example.studio" }, { prompt: "linkedin", label: "LinkedIn", url: "https://www.linkedin.com/in/example" }],
  photos: [{ id: 1, url: amara, alt: "The studio on a Tuesday" }, { id: 2, url: naomi, alt: "The reading corner, finished" }, { id: 3, url: elena, alt: "Opening day flowers" }],
  tabs: [
    { id: "story", label: "My story", answers: [
      place("live_now", "Astoria"), place("grew_up", "Novi Sad", "Serbia"),
      { prompt: "lived_elsewhere", tab: "story", label: "Where else have you lived?", text: "Lisbon, Montréal", value: { kind: "places", places: [{ place: "Lisbon" }, { place: "Montréal" }] } },
      name("school", "Pratt, architecture"), line("first_job", "Scooping gelato on Ditmars"),
      ans("business_story", { kind: "story", text: "A neighbor asked me to look at her crumbling stoop.\nThen her sister asked about a kitchen.\nThree years later we’re six people and a dog." }),
      name("friends_word", "Unflappable"),
    ] },
    { id: "business", label: "My business", answers: [
      line("what_i_do", "Renovations and small buildings that feel like home"),
      list("services", ["Renovations", "Small new builds", "Permit drawings", "Shop fit-outs"]),
      ans("promotion", { kind: "promotion", text: "Free 30-minute renovation consult", ends: "2027-01-31" }),
      line("project", "A rooftop garden for a Steinway St bakery"),
      list("can_help", ["Reading a floor plan", "Talking to contractors", "Landmarks rules"]),
    ] },
    { id: "looking", label: "Looking for", answers: [line("looking_for", "Makers and developers working on community spaces"), line("community_question", "Who’s the best tile shop in Queens?")] },
    { id: "favorites", label: "Favorites", answers: [
      name("spot", "Café Grumpy", { count: 3, you: true }),
      title("book", "The Power Broker", "Robert Caro", { count: 1, you: false }),
      title("screen", "Columbo", undefined, { count: 0, you: false }),
      title("song", "Dreams", "Fleetwood Mac", { count: 4, you: false }),
      line("motto", "Measure twice"),
    ] },
    { id: "month", label: "This month", answers: [] },
  ],
  youBoth: [{ prompt: "grew_up", text: "grew up in Serbia" }, { prompt: "spot", text: "go to Café Grumpy" }],
  neighbors: [lexMember],
};

/** Her own page, half filled: §9's own-page empty states. */
export const lexOwnProfile: LexiconProfile = {
  card: { ...lexNoPhoto, back: { answers: [] } }, own: true, memberSince: "2026-10-02T00:00:00Z", articles: true,
  seen: { listed: true, hidden: ["fun"], constellation: ["story"] },
  star: { points: { cover: true, story: false, business: true, favorites: false, looking: false }, lit: 2, full: false },
  tabs: [
    { id: "story", label: "My story", answers: [] },
    { id: "business", label: "My business", answers: [line("what_i_do", "I make small-business books feel calm")] },
    { id: "looking", label: "Looking for", answers: [] },
    { id: "favorites", label: "Favorites", answers: [] },
    { id: "month", label: "This month", answers: [] },
  ],
  youBoth: null, neighbors: [],
};

/** Another member's page with nothing in it yet and nothing shared. */
export const lexEmptyProfile: LexiconProfile = {
  ...lexOwnProfile, own: false, seen: undefined, tabs: lexOwnProfile.tabs.map((tab) => ({ ...tab, answers: [] })), youBoth: [],
};

export const lexMonth = [
  { id: "ev1", slug: "sunday-coffee-astoria", title: "Sunday coffee in Astoria", starts_at: "2026-12-13T15:00:00Z", location: "Kinship Coffee", neighborhood: "Astoria" },
  { id: "ev2", slug: "headshot-day", title: "Headshot day at 67 West St", starts_at: "2026-12-18T17:30:00Z", location: "67 West St", neighborhood: "Greenpoint" },
];
