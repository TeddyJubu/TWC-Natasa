// Made-up Lexicon cards and profiles (fictional women, stock portraits) for the /components showcase and the tests:
// every card version and the profile page, in exactly the shapes T-B's read models return. Never real members.
import type { AnswerView, LexiconCard, LexiconProfile, ProfileStar, PromptId, TabId } from "@/features/directory/lexicon-shape";
import amara from "./assets/member-amara.jpg";
import simone from "./assets/member-simone.jpg";
import priya from "./assets/member-priya.jpg";
import elena from "./assets/member-elena.jpg";
import naomi from "./assets/member-naomi.jpg";

const tabOf: Record<PromptId, TabId> = {
  live_now: "story", grew_up: "story", lived_elsewhere: "story", school: "story", first_job: "story", business_story: "story", friends_word: "story",
  what_i_do: "business", services: "business", promotion: "business", project: "business", can_help: "business",
  looking_for: "looking", community_question: "looking",
  spot: "favorites", book: "favorites", screen: "favorites", podcast: "favorites", song: "favorites", dream_trip: "favorites", motto: "favorites",
  coffee_or_tea: "fun", best_advice: "fun", want_to_learn: "fun", hidden_talent: "fun", recharge: "fun",
};
const line = (prompt: PromptId, label: string, text: string, meToo?: AnswerView["meToo"]): AnswerView =>
  ({ prompt, tab: tabOf[prompt], label, text, value: { kind: "line", text }, ...(meToo ? { meToo } : {}) });
const place = (prompt: PromptId, label: string, p: string, country?: string): AnswerView =>
  ({ prompt, tab: tabOf[prompt], label, text: country ? `${p}, ${country}` : p, value: { kind: "place", place: p, country } });
const title = (prompt: PromptId, label: string, t: string, by: string | undefined, meToo: AnswerView["meToo"]): AnswerView =>
  ({ prompt, tab: tabOf[prompt], label, text: by ? `${t} by ${by}` : t, value: { kind: "title", title: t, by }, meToo });
const list = (prompt: PromptId, label: string, items: string[]): AnswerView =>
  ({ prompt, tab: tabOf[prompt], label, text: items.join(", "), value: { kind: "list", items } });

const fullStar: ProfileStar = { points: { cover: true, story: true, business: true, favorites: true, looking: true }, lit: 5, full: true };

export const lexMember: LexiconCard = {
  key: "catalogue-12", catalogueNumber: 12, slug: "amara-singh-12", name: "Amara Singh", role: "Ceramic artist", business: "Soft Earth Studio",
  neighborhood: "Long Island City", constellation: "wq", image: amara, imageAlt: "Amara Singh in her sunlit ceramics studio",
  currently: "glazing 40 mugs for the spring market", tier: "member", founding: true, ambassador: false, starFull: false,
  back: {
    answers: [place("grew_up", "Where did you grow up?", "Belgrade", "Serbia"), title("book", "Book on your nightstand", "Tomorrow, and Tomorrow, and Tomorrow", "Gabrielle Zevin", { count: 4, you: false }), line("spot", "Your favorite neighborhood spot", "Ovenly, for the salted chocolate cookie")],
    lookingFor: "A shop that wants a small run of hand-thrown tableware",
  },
};

export const lexBusiness: LexiconCard = {
  key: "catalogue-7", catalogueNumber: 7, slug: "simone-brooks-7", name: "Simone Brooks", role: "Architect", business: "Common Ground Architecture",
  neighborhood: "Astoria", constellation: "wq", image: simone, imageAlt: "Simone Brooks in her architecture studio",
  currently: "drawing a rooftop garden for a Steinway St bakery", tier: "business", founding: false, ambassador: false, starFull: true,
  back: {
    answers: [line("first_job", "Your first job", "Scooping gelato on Ditmars"), place("dream_trip", "Dream trip", "Hokkaido in winter"), line("friends_word", "The word your friends use for you", "Unflappable")],
    lookingFor: "Makers and developers working on community spaces",
    promotion: "Free 30-minute renovation consult through January",
  },
};

export const lexAmbassador: LexiconCard = {
  key: "catalogue-3", catalogueNumber: 3, slug: "priya-raman-3", name: "Priya Raman", role: "Pilates instructor", business: "Studio Lumen",
  neighborhood: "Greenpoint", constellation: "nb", image: priya, imageAlt: "Priya Raman smiling outdoors",
  currently: "teaching sunrise mat classes in McCarren Park", tier: "member", founding: true, ambassador: true, starFull: true,
  back: {
    answers: [line("coffee_or_tea", "Morning coffee or tea?", "Matcha, always"), title("podcast", "Podcast", "How I Built This", undefined, { count: 2, you: true }), line("motto", "Your motto", "Show up, then show up again")],
    lookingFor: "Two more women to co-host our Sunday walks",
  },
};

export const lexNoPhoto: LexiconCard = {
  key: "catalogue-41", catalogueNumber: 41, slug: "thao-nguyen-41", name: "Thao Nguyen", role: "Bookkeeper", business: "",
  neighborhood: "Park Slope", constellation: "sb", tier: "member", founding: false, ambassador: false, starFull: false,
  back: { answers: [line("what_i_do", "What do you do, in one line?", "I make small-business books feel calm")] },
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
  back: { answers: [line("best_advice", "Best advice you’ve been given", "Read it out loud before you send it")], lookingFor: "Illustrators who love the city" },
};

export const lexCards = [lexMember, lexBusiness, lexAmbassador, lexNoPhoto, lexUptown];

/** Another member's full page, seen by a member who shares three things with her. */
export const lexProfile: LexiconProfile = {
  card: lexBusiness, own: false, memberSince: "2026-03-14T00:00:00Z",
  bio: "Simone designs homes and neighborhood spaces with an eye for daylight, reuse and materials that last.",
  website: "https://example.com", star: fullStar,
  tabs: [
    { id: "story", label: "My story", answers: [
      place("live_now", "Where do you live now?", "Astoria"), place("grew_up", "Where did you grow up?", "Novi Sad", "Serbia"),
      { prompt: "lived_elsewhere", tab: "story", label: "Where else have you lived?", text: "Lisbon, Montréal", value: { kind: "places", places: [{ place: "Lisbon" }, { place: "Montréal" }] } },
      line("school", "School or what you studied", "Pratt, architecture"), line("first_job", "Your first job", "Scooping gelato on Ditmars"),
      { prompt: "business_story", tab: "story", label: "How your business started, in 3 sentences", text: "A neighbor asked me to look at her crumbling stoop.\nThen her sister asked about a kitchen.\nThree years later we’re six people and a dog.", value: { kind: "story", text: "" } },
      line("friends_word", "The word your friends use for you", "Unflappable"),
    ] },
    { id: "business", label: "My business", answers: [
      line("what_i_do", "What do you do, in one line?", "Renovations and small buildings that feel like home"),
      list("services", "Services or products", ["Renovations", "Small new builds", "Permit drawings", "Shop fit-outs"]),
      { prompt: "promotion", tab: "business", label: "Your current promotion", text: "Free 30-minute renovation consult (until Jan 31)", value: { kind: "promotion", text: "Free 30-minute renovation consult", ends: "2027-01-31" } },
      line("project", "A project you’re working on", "A rooftop garden for a Steinway St bakery"),
      list("can_help", "I can help with…", ["Reading a floor plan", "Talking to contractors", "Landmarks rules"]),
    ] },
    { id: "looking", label: "Looking for", answers: [line("looking_for", "What are you looking for right now?", "Makers and developers working on community spaces"), line("community_question", "A question you’re asking the community", "Who’s the best tile shop in Queens?")] },
    { id: "favorites", label: "Favorites", answers: [
      line("spot", "Your favorite neighborhood spot", "Café Grumpy", { count: 3, you: true }),
      title("book", "Book on your nightstand", "The Power Broker", "Robert Caro", { count: 1, you: false }),
      title("screen", "Movie or series you love", "Columbo", undefined, { count: 0, you: false }),
      title("song", "Song on repeat", "Dreams", "Fleetwood Mac", { count: 6, you: false }),
      line("motto", "Your motto", "Measure twice", { count: 0, you: false }),
    ] },
    { id: "month", label: "This month", answers: [] },
  ],
  youBoth: [{ prompt: "grew_up", text: "grew up in Serbia" }, { prompt: "recharge", text: "recharge at Pilates" }, { prompt: "spot", text: "go to Café Grumpy" }],
  neighbors: [lexMember, lexAmbassador],
};

/** Her own page, half filled: §9's own-page empty states. */
export const lexOwnProfile: LexiconProfile = {
  card: { ...lexNoPhoto, back: { answers: [] } }, own: true, memberSince: "2026-10-02T00:00:00Z",
  star: { points: { cover: true, story: false, business: true, favorites: false, looking: false }, lit: 2, full: false },
  tabs: [
    { id: "story", label: "My story", answers: [] },
    { id: "business", label: "My business", answers: [line("what_i_do", "What do you do, in one line?", "I make small-business books feel calm")] },
    { id: "looking", label: "Looking for", answers: [] },
    { id: "favorites", label: "Favorites", answers: [] },
  ],
  youBoth: null, neighbors: [],
};

/** Another member's page with nothing in it yet and nothing shared. */
export const lexEmptyProfile: LexiconProfile = {
  ...lexOwnProfile, own: false, youBoth: [],
};

export const lexMonth = [
  { id: "ev1", slug: "sunday-coffee-astoria", title: "Sunday coffee in Astoria", starts_at: "2026-12-13T15:00:00Z", location: "Kinship Coffee", neighborhood: "Astoria" },
  { id: "ev2", slug: "headshot-day", title: "Headshot day at 67 West St", starts_at: "2026-12-18T17:30:00Z", location: "67 West St", neighborhood: "Greenpoint" },
];
