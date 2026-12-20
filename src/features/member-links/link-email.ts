// The email that brings a member her personal link (kind `member.personal_link`): one builder for the mail the server
// sends, Eve's confirm card (which shows LINK_PLACEHOLDER where the link goes) and the email samples. Pure.
import type { Purpose } from "./member-links.server";

/** What the admin's card shows in place of the link: the link itself is only ever in the mail. */
export const LINK_PLACEHOLDER = "[her private link]";

const WORDS: Record<Purpose, { subject: string; intro: string; label: string }> = {
  review: {
    subject: "Your member review for The Women’s Collective",
    intro: "Please check the details we keep about you, and tell us what we may share. Your private page shows only your own record, and nothing is published automatically.",
    label: "Open your member review",
  },
  spotlight: {
    subject: "Your Weekly Spotlight for The Women’s Collective",
    intro: "We’d love to tell your story in our Weekly Spotlight. Answer a few questions in your own words; we’ll check with you before anything is published.",
    label: "Open your Spotlight form",
  },
};

export const personalLinkMail = (purpose: Purpose, first: string, link: string, days: number): { subject: string; text: string } => ({
  subject: WORDS[purpose].subject,
  text: `Hi ${first},

${WORDS[purpose].intro}

${WORDS[purpose].label}: ${link}

The link is only for you, so please don’t forward it. It works once, within ${days} days, and replaces any we sent you before. If something goes wrong, reply to this email and we’ll send a fresh one.

The Women’s Collective
`,
});
