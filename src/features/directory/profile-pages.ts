// What each page of a member's book holds (DESIGN.md "Profile"): her answers in the order the design sets them, under
// her own first-person labels, and the small readings the pages need (an Instagram handle, a discount's size). No
// markup; ProfileBook.tsx draws it. A page with nothing on it isn't a page.
import { safeHref } from "@/index";
import type { AnswerView, LexiconProfile, MonthEvent, PromptId, SeenPart, TabId } from "./lexicon-shape";

/** Her answer's heading on her own page, in her voice; the prompt's question is /account's. */
export const PAGE_LABELS: Partial<Record<PromptId, string>> = {
  live_now: "Where I live now", grew_up: "Where I grew up", lived_elsewhere: "Where else I’ve lived", school: "What I studied",
  first_job: "My first job", business_story: "How my business started", friends_word: "The word my friends use for me",
  what_i_do: "What I do", can_help: "I can help with", services: "What I offer", project: "What I’m working on",
  community_question: "A question for the Collective", looking_for: "What I’m looking for",
  book: "Book", screen: "Movie or show", podcast: "Podcast", song: "Song", dream_trip: "Dream trip", spot: "Neighborhood spot",
  motto: "A line I live by",
  coffee_or_tea: "Coffee or tea", recharge: "How I recharge", hidden_talent: "My hidden talent", want_to_learn: "What I’d love to learn",
  best_advice: "The best advice I ever got",
};

const ORDER: Partial<Record<TabId, readonly PromptId[]>> = {
  story: ["live_now", "grew_up", "lived_elsewhere", "school", "first_job", "business_story", "friends_word"],
  business: ["what_i_do", "can_help", "services", "project", "promotion"],
  looking: ["community_question", "looking_for"],
  favorites: ["book", "screen", "podcast", "song", "dream_trip", "spot", "motto"],
  fun: ["coffee_or_tea", "recharge", "hidden_talent", "want_to_learn", "best_advice"],
};

export type PageId = "story" | "business" | "looking" | "favorites" | "fun";
export type BookPage = { id: PageId; title: string; anchor: string; answers: AnswerView[] };
export type BookLink = { label: string; href: string; icon: "instagram" | "globe" | "arrow-up-right" };

const PAGES: readonly Omit<BookPage, "answers">[] = [
  { id: "story", title: "My story", anchor: "my-story" },
  { id: "business", title: "My business", anchor: "my-business" },
  { id: "looking", title: "Looking for", anchor: "looking-for" },
  { id: "favorites", title: "Favorites", anchor: "favorites" },
  { id: "fun", title: "Just for fun", anchor: "just-for-fun" },
];

/** "@softearth" from her Instagram's address; null when it names no account. */
export function instagramHandle(url: string): string | null {
  try {
    const u = new URL(url);
    const account = /(^|\.)instagram\.com$/.test(u.hostname) ? u.pathname.split("/")[1] : "";
    return account && /^[\w.]{1,30}$/.test(account) ? `@${account}` : null;
  } catch { return null; }
}

/** Her own page is the one others get: a part she hides from everyone isn't drawn on it either. */
export const hides = (profile: Pick<LexiconProfile, "seen">, part: SeenPart) => profile.seen?.hidden.includes(part) === true;

/** Where else she is: her socials, when this reader may see them, then her website. Only http(s) addresses. */
export function linksOf(profile: Pick<LexiconProfile, "socials" | "website" | "seen">): BookLink[] {
  const out: BookLink[] = [];
  for (const s of hides(profile, "articles") ? [] : profile.socials ?? []) {
    const href = safeHref(s.url);
    if (href) out.push(s.prompt === "instagram" ? { label: instagramHandle(s.url) ?? s.label, href, icon: "instagram" } : { label: s.label, href, icon: "arrow-up-right" });
  }
  const site = profile.website ? safeHref(profile.website) : undefined;
  if (site) {
    let label = "Website";
    try { label = new URL(site).hostname.replace(/^www\./, ""); } catch { /* a relative address: the word stands */ }
    out.push({ label, href: site, icon: "globe" });
  }
  return out;
}

/** The size of her offer, set large on the coupon, when her words carry one: "15%", "$20". */
export const offerSize = (text: string): string | null => /(?:\$\d{1,4}(?:\.\d\d)?(?!\d)|\b\d{1,3}\s?%)/.exec(text)?.[0].replace(/\s/g, "") ?? null;

/** The pages with something on them that this reader may see, in the book's order. */
export function pagesOf(profile: LexiconProfile, events: readonly MonthEvent[], links: readonly BookLink[]): BookPage[] {
  return PAGES.flatMap((p) => {
    const tab = profile.tabs.find((t) => t.id === p.id);
    const order = ORDER[p.id]!;
    const answers = tab && !hides(profile, p.id) ? [...tab.answers].sort((a, b) => order.indexOf(a.prompt) - order.indexOf(b.prompt)) : [];
    const more = p.id === "fun" && (events.length > 0 || links.length > 0);
    return answers.length || more ? [{ ...p, answers }] : [];
  });
}

/** Her page as paper: one side of the book each, My business and Looking for sharing one, two sides to a spread. */
export function spreadsOf(pages: readonly BookPage[]): BookPage[][][] {
  const sides: BookPage[][] = [];
  for (const p of pages) {
    const last = sides.at(-1);
    if (p.id === "looking" && last?.[0]?.id === "business") last.push(p);
    else sides.push([p]);
  }
  const spreads: BookPage[][][] = [];
  for (let i = 0; i < sides.length; i += 2) spreads.push(sides.slice(i, i + 2));
  return spreads;
}
