// Eve's operations on what members share with each other: the feed, articles, the weekly question's answers, Guestbook
// notes, market listings and introductions, across the club. Every read is the site's own, so what a member's page
// hides stays hidden; moderating any of it stays with delete_post, delete_reply and the Members operations.
import { adminArticles } from "@/features/articles/articles.server";
import { feedPost } from "@/features/feed/feed.server";
import { adminGuestbookNotes } from "@/features/guestbook/guestbook.server";
import { introduce, NOTE_MAX, PAIR_DAYS, planIntroduction } from "@/features/introductions/introductions.server";
import { adminMarketListings } from "@/features/market/market.server";
import { adminWeeklyAnswers } from "@/features/weekly/weekly.server";
import { card, who } from "../cards.server";
import { read, write, type EveOperation } from "../define.server";

export const COMMUNITY_OPS: Record<string, EveOperation> = {
  get_post: read("feed", "Read one newsfeed post with its replies", `{ id: the post's id, as read_feed gives it }`, (c, i) => feedPost(c, i)),
  list_articles: read("members", "List every member's published articles, newest first", `{ query?: words in the title, the author's name or the text, offset?: number } (each with the id remove_article takes)`, (c, i) => adminArticles(c, i)),
  list_weekly_answers: read("members", "List the answers to a week's question that members show", `{ week?: "YYYY-MM-DD" (a Monday; this week when left out) } (each with the slug remove_weekly_answer takes)`, (c, i) => adminWeeklyAnswers(c, i)),
  list_recent_guestbook_notes: read("members", "List the Guestbook notes shown on members' pages, newest first", "{} (each with the id remove_guestbook_note takes)", (c) => adminGuestbookNotes(c)),
  list_market_listings: read("members", "List the market listings shown on members' pages, newest first", "{} (each with the id remove_market_item takes)", (c) => adminMarketListings(c)),

  introduce_members: write("members", "Introduce two members to each other by email", `{ a, b: the two members' catalogue_number, as list_members gives it, note?: one line from the admin, up to ${NOTE_MAX} characters } (the admin in this chat is the introducer, named in both emails; only members listed in the directory)`,
    (c, i) => introduce(c, i), {
      notifies: true,
      outcome: () => ({ text: "Introduced them: an email to each of the two is queued.", ok: true }),
      card: {
        // Its emails are outbox rows, which go with the rollback: the limits refuse before there is a card.
        rehearse: true,
        keys: ["a", "b", "note"],
        describe: (c, i) => {
          const { by, a, b, note, emails } = planIntroduction(c, i);
          const [toA, toB] = [who(a.full_name, a.email), who(b.full_name, b.email)];
          return card(`${toA} and ${toB}`, [
            { label: "Introduced by", after: by.trim() || "A member (your profile has no name)" },
            { label: "Your note", after: note || "None" },
            ...emails.map(({ to, subject, text }) => ({ label: `Email to ${who(to.full_name, to.email)}`, after: `${subject}\n\n${text.trim()}` })),
          ], { emails: `${toA} and ${toB}, one email each`, notes: [
            "Neither email shows the other’s address. Each also ends with her own link to turn these emails off.",
            `It counts as an introduction you made. The same two can’t be introduced again for ${PAIR_DAYS} days.`,
            "It can’t be taken back once confirmed.",
          ] });
        },
      },
    }),
};
