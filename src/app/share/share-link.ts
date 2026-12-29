// Sharing a post or an article of this site: the one set of words and addresses behind the Share menu (`ShareMenu`).
// Nothing here fetches anything: every target is a plain link the member's own click opens.
import { siteUrl } from "@/app/site-url";
import type { Audience } from "@/features/feed/audience";

/** What is being shared. A draft is never one of these: only a published article and a post in the feed have a Share. */
export type ShareKind = "post" | "article";

/**
 * Fixed and neutral on purpose: what leaves the site with a link names no member, no post text and nothing of an article.
 * `note` is the one line the menu says about who can open the link.
 */
type Words = { title: string; message: string; note: string };
export const SHARE_WORDS: Record<ShareKind, Words> = {
  post: {
    title: "A post in The Women’s Collective newsfeed",
    message: "A post in The Women’s Collective newsfeed. Members can read it once signed in.",
    note: "Only signed-in members who can see this post can open it.",
  },
  article: {
    title: "An article from The Women’s Collective",
    message: "An article from The Women’s Collective. Members can read it; anyone else may be asked to sign in.",
    note: "Members can read it. Anyone else may be asked to sign in.",
  },
};

/** The same for one whose writer lets anyone with the link read it. */
const PUBLIC_WORDS: Record<ShareKind, Words> = {
  post: { title: "A post from The Women’s Collective", message: "A post from The Women’s Collective.", note: "Anyone with this link can open it, signed in or not." },
  article: { title: "An article from The Women’s Collective", message: "An article from The Women’s Collective.", note: "Anyone with this link can open it, signed in or not." },
};
/** What the menu and the link say, by who can see it. Left out: a post its constellation, an article every member. */
export function shareWords(kind: ShareKind, audience?: Audience): Words {
  const words = SHARE_WORDS[kind];
  if (audience === "public") return PUBLIC_WORDS[kind];
  if (kind === "post" && audience === "members") return { ...words, note: "Any signed-in member can open it." };
  if (kind === "article" && audience === "area") return { ...words, message: "An article from The Women’s Collective. Members can read it once signed in.", note: "Only signed-in members who can see this article can open it." };
  return words;
}

/** The full address of a path on this site: the site's own origin (APP_URL; in a page without one, the page's own), never a host written in code. */
export const shareUrl = (path: string) => new URL(path, siteUrl() ?? window.location.origin).href;

export type ShareTarget = { id: string; label: string; href: string; /** Opens in a new tab (the web ones); mail and text hand over to the device's own app. */ tab: boolean };

/** The ways to send the link on, besides the copy button and the device's own share sheet. Plain `https:`, `mailto:` and `sms:` links. */
export function shareTargets(kind: ShareKind, url: string, audience?: Audience): ShareTarget[] {
  const { title, message } = shareWords(kind, audience);
  const q = encodeURIComponent;
  return [
    { id: "whatsapp", label: "WhatsApp", href: `https://wa.me/?text=${q(`${message} ${url}`)}`, tab: true },
    { id: "facebook", label: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${q(url)}`, tab: true },
    { id: "x", label: "X", href: `https://x.com/intent/post?text=${q(message)}&url=${q(url)}`, tab: true },
    { id: "linkedin", label: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${q(url)}`, tab: true },
    { id: "email", label: "Email", href: `mailto:?subject=${q(title)}&body=${q(`${message}\n\n${url}`)}`, tab: false },
    { id: "text", label: "Text message", href: `sms:?&body=${q(`${message} ${url}`)}`, tab: false },
  ];
}

/** The device's own share sheet, where it has one. */
export const canShareNatively = () => typeof navigator !== "undefined" && typeof navigator.share === "function";
