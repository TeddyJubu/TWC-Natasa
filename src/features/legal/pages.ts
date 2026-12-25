// The three legal pages' addresses, names and heads, kept apart from their text (content.ts): the footer is on every
// page and a route's `head` stays in the route file, so importing the documents in either would put them in the
// JavaScript every page loads (src/app/code-split.test.ts).

/** The three pages, in tab order. */
export const LEGAL_PAGES = [
  { to: "/privacy", label: "Privacy policy" },
  { to: "/terms", label: "Terms of membership" },
  { to: "/code-of-conduct", label: "Code of conduct" },
] as const;
export type LegalPath = (typeof LEGAL_PAGES)[number]["to"];

const HEADS: Record<LegalPath, { title: string; description: string }> = {
  "/privacy": {
    title: "Privacy Policy — The Women’s Collective",
    description: "What The Women’s Collective holds about visitors, applicants and members, who can see it, which services handle it, and how to delete it.",
  },
  "/terms": {
    title: "Terms of Membership — The Women’s Collective",
    description: "The terms of membership in The Women’s Collective: applying, plans and payments, your account, the directory, what you post, events and leaving.",
  },
  "/code-of-conduct": {
    title: "Code of Conduct — The Women’s Collective",
    description: "What members of The Women’s Collective expect of each other, the directory rule, and how to report something.",
  },
};

/** A legal page's head: its title and description, and their Open Graph twins. */
export function legalHead(path: LegalPath) {
  const { title, description } = HEADS[path];
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  };
}
