// Eve's operations on members' pages and the Lexicon (TWCN-20): badges, Stars of the Month, the Monday highlight,
// articles, Guestbook notes, market listings and the weekly question. Each calls the admin page's own domain function,
// and each write carries its confirm card (`card`, cards.server.ts's shape), read from the database.
import { createHmac, randomBytes } from "node:crypto";
import { allowance, liftArticleLimit, monthOf, removeArticle } from "@/features/articles/articles.server";
import { setAwardedBadge, setStarOfTheMonth } from "@/features/badges/badges.server";
import { AWARDED, BADGES, clubMonth, isAwardedBadge, isMonth } from "@/features/badges/rules";
import { adminRemoveGuestbookNote, guestbook } from "@/features/guestbook/guestbook.server";
import { adminHighlights, clearHighlight, pickHighlight } from "@/features/highlights/highlights.server";
import { marketTab, removeMarketItem } from "@/features/market/market.server";
import { KIND_LABELS, type MarketKind } from "@/features/market/market";
import { catalogueFromSlug } from "@/features/members/map";
import { removeWeeklyAnswer, removeWeeklyQuestion, setWeeklyQuestion } from "@/features/weekly/weekly.server";
import { topicOf } from "@/features/weekly/weekly-email.server";
import { isMonday, mondayOf, WEEKLY_TABS, type WeeklyTab } from "@/features/weekly/weekly";
import { canSee } from "@/features/lexicon/lexicon.server";
import { TABS, tabLabel, type Visibility } from "@/features/lexicon/prompts";
import { conOf } from "@/features/directory/people";
import { tx, type DB } from "@/server/db";
import { weeklyEmailOn } from "@/server/config";
import { AccessError } from "@/server/guard";
import { bad, isObject } from "@/server/validate";
import { card, day, idOf, memberLabel, memberRow, missing, NO_EMAIL, plural, who, yesNo, type In } from "../cards.server";
import { read, write, type EveOperation } from "../define.server";

/** The page's confirmation, given by the operation itself: the model never sends it (no card takes `confirm`). */
const confirmed = (i: unknown) => ({ ...(isObject(i) ? i : {}), confirm: true });
const nameOf = (db: DB, id: string) => {
  const m = db.prepare(`select p.full_name as name, u.email from profiles p left join "user" u on u.id = p.id where p.id = ?`).get(id) as { name: string | null; email: string | null } | undefined;
  return m ? who(m.name, m.email) : "A removed account";
};

/**
 * Words a member keeps from the admins' pages (a note she hasn't approved, a tab she hides, a listing only she sees)
 * stay off the card too: it says why, and still names what is removed.
 */
const unseen = (why: string) => `Not shown: ${why}`;
/**
 * Which version of a row a card was made from, as an opaque mark: keyed with this process's own random key, so it
 * tells nobody when the row last changed, and an edit after the card changes the card, words shown or not.
 */
const REVISION_KEY = randomBytes(32);
export const revision = (...parts: (string | number)[]) => `Revision ${createHmac("sha256", REVISION_KEY).update(parts.join("\u0000")).digest("hex").slice(0, 12)}.`;
const catalogueOf = (db: DB, id: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(id) as { n: number | null } | undefined)?.n ?? null;

// Badges and Stars of the Month (badges.server.ts)
const hasBadge = (db: DB, id: string, badge: string) => !!db.prepare("select 1 from member_badges where user_id = ? and badge = ?").get(id, badge);
const starOf = (db: DB, month: string) => (db.prepare("select user_id from star_of_the_month where month = ?").get(month) as { user_id: string } | undefined)?.user_id ?? null;
/** As setStarOfTheMonth reads it: a month, and a member's id or null. */
function starInput(i: In): { month: string; id: string | null } {
  if (!isMonth(i.month)) throw bad("month");
  if (i.id !== null && typeof i.id !== "string") throw bad("id");
  return { month: i.month, id: i.id };
}

// The Monday highlight (highlights.server.ts)
/** As pickHighlight and clearHighlight read the week: a Monday, this week or later. */
function highlightWeek(v: unknown): string {
  const week = typeof v === "string" && isMonday(v) ? v : null;
  if (!week) throw new AccessError("Pick a Monday.", 400);
  if (week < mondayOf()) throw new AccessError("That Monday has passed. Pick this week or a later one.", 400);
  return week;
}
const pickOf = (db: DB, week: string) => (db.prepare("select member_id from monday_highlights where week = ?").get(week) as { member_id: string } | undefined)?.member_id ?? null;
const NOTHING_SENT = "Nothing is sent. For that week, the picked member’s card in the members’ directory says “Featured this week”.";

// The weekly question (weekly.server.ts)
type Question = { question: string; tab: WeeklyTab; choices: string };
const questionRow = (db: DB, week: string) => db.prepare("select question, tab, choices from weekly_questions where week = ?").get(week) as Question | undefined;
const choicesOf = (json: string): string[] => {
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
};
const choicesText = (q: Question) => (choicesOf(q.choices).length ? choicesOf(q.choices).join(" / ") : "None: a short written answer");
const answersTo = (db: DB, week: string) => (db.prepare("select count(*) as n from weekly_answers where week = ?").get(week) as { n: number }).n;
const waitingMails = (db: DB, week: string) =>
  (db.prepare("select count(*) as n from outbox where kind = 'email' and status = 'pending' and topic = ?").get(topicOf(week)) as { n: number }).n;
const weekOfQuestion = (week: string) => `The weekly question for the week of ${week}`;

export const MEMBER_OPS: Record<string, EveOperation> = {
  list_monday_highlights: read("members", "List the Monday highlights picked for this week and the weeks around it", "{}", (c) => adminHighlights(c)),

  set_awarded_badge: write("members", "Give or take back an awarded badge", `{ id: the member's id, badge: ${AWARDED.map((b) => `"${b}"`).join(" | ")}, awarded: boolean }`,
    (c, i) => setAwardedBadge(c, i), {
      card: {
        rehearse: true,
        keys: ["id", "badge", "awarded"],
        describe: ({ db }, i) => {
          const m = memberRow(db, idOf(i.id, "member"));
          if (!isAwardedBadge(i.badge)) throw bad("badge");
          if (typeof i.awarded !== "boolean") throw bad("awarded");
          const has = hasBadge(db, String(i.id), i.badge);
          return card(memberLabel(m), [{ label: BADGES[i.badge].label, before: yesNo(has), after: yesNo(i.awarded) }], { emails: "", notes: [
            has === i.awarded ? (has ? "She already has this badge: nothing changes." : "She doesn’t have this badge: nothing changes.") : "It shows on her card and profile while she is listed.",
            NO_EMAIL,
          ] });
        },
      },
      undo: (c, i) => (isAwardedBadge(i.badge) && hasBadge(c.db, String(i.id), i.badge) !== i.awarded
        ? { operation: "set_awarded_badge", input: { id: i.id, badge: i.badge, awarded: !i.awarded } } : null),
    }),

  set_star_of_the_month: write("members", "Name or clear a Star of the Month", `{ month: "YYYY-MM", id: the member's id | null (null clears it) }`,
    (c, i) => setStarOfTheMonth(c, i), {
      card: {
        rehearse: true,
        keys: ["month", "id"],
        describe: ({ db }, i) => {
          const { month, id } = starInput(i);
          if (id !== null && !db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(id)) {
            throw new AccessError("Only an approved member can be a Star of the Month.", 409);
          }
          const before = starOf(db, month);
          return card(`Star of the Month, ${month}`, [{ label: "Star", before: before ? nameOf(db, before) : "Nobody", after: id ? nameOf(db, id) : "Nobody" }], { emails: "", notes: [
            before === id && "That is already so: nothing changes.",
            month === clubMonth() ? "It is this month (New York time): the badge moves on the cards now." : "The badge shows on her card in that month (New York time).",
            NO_EMAIL,
          ] });
        },
      },
      undo: (c, i) => {
        const { month, id } = starInput(i);
        const before = starOf(c.db, month);
        return before === id ? null : { operation: "set_star_of_the_month", input: { month, id: before } };
      },
    }),

  pick_monday_highlight: write("members", "Pick the member for a Monday highlight", `{ week: "YYYY-MM-DD" (a Monday, this week or later), member: the member's id (one list_monday_highlights names as a candidate) }`,
    (c, i) => pickHighlight(c, i), {
      card: {
        rehearse: true,
        keys: ["week", "member"],
        describe: ({ db }, i) => {
          const week = highlightWeek(i.week);
          const member = idOf(i.member, "member");
          const before = pickOf(db, week);
          return card(`Monday highlight, week of ${week}`, [{ label: "Picked", before: before ? nameOf(db, before) : "Nobody", after: nameOf(db, member) }], { emails: "", notes: [
            before === member && "She is already picked for that Monday: nothing changes.",
            NOTHING_SENT,
          ] });
        },
      },
      undo: (c, i) => {
        const week = highlightWeek(i.week);
        const before = pickOf(c.db, week);
        if (before === i.member) return null;
        return before ? { operation: "pick_monday_highlight", input: { week, member: before } } : { operation: "clear_monday_highlight", input: { week } };
      },
    }),

  clear_monday_highlight: write("members", "Take back a Monday highlight pick", `{ week: "YYYY-MM-DD" (a Monday, this week or later) }`,
    (c, i) => clearHighlight(c, i), {
      card: {
        rehearse: true,
        keys: ["week"],
        describe: ({ db }, i) => {
          const week = highlightWeek(i.week);
          const before = pickOf(db, week);
          if (!before) throw missing("Monday highlight pick");
          return card(`Monday highlight, week of ${week}`, [{ label: "Picked", before: nameOf(db, before), after: "Nobody" }], { emails: "", notes: [NOTHING_SENT] });
        },
      },
      undo: (c, i) => {
        const week = highlightWeek(i.week);
        const before = pickOf(c.db, week);
        return before ? { operation: "pick_monday_highlight", input: { week, member: before } } : null;
      },
    }),

  lift_article_limit: write("members", "Lift a member's article limit for this month", `{ memberId }`, (c, i) => liftArticleLimit(c, i), {
    card: {
      rehearse: true,
      keys: ["memberId"],
      describe: ({ db }, i) => {
        const id = idOf(i.memberId, "member");
        const m = memberRow(db, id);
        const month = monthOf();
        const now = allowance(db, { id, email: "" }, month);
        const limit = (n: number | null) => (n === null ? "no limit" : `a limit of ${n}`);
        return card(memberLabel(m), [{ label: `Articles published in ${month}`, before: `${now.used}, ${limit(now.limit)}`, after: `${now.used}, no limit` }], { emails: "", notes: [
          now.limit === null && db.prepare("select 1 from article_lifts where member_id = ? and month = ?").get(id, month) ? "It is already lifted for this month: nothing changes." : null,
          `Only for ${month} (New York time): next month her tier’s limit applies again.`,
          NO_EMAIL,
        ] });
      },
    },
  }),

  remove_article: write("members", "Remove a member's article for good", `{ id: the article's id }`, (c, i) => removeArticle(c, i), {
    destructive: true,
    card: {
      keys: ["id"],
      describe: ({ db }, i) => {
        const a = db.prepare(`select author_id, title, status, cover, published_at, updated_at, (select count(*) from feed_posts f where f.article_id = a.id) as posts,
            (select count(*) from feed_replies r join feed_posts f on f.id = r.post_id where f.article_id = a.id) as replies,
            (select count(*) from feed_loves l join feed_posts f on f.id = l.post_id where f.article_id = a.id) as loves
          from articles a where id = ?`).get(idOf(i.id, "article")) as
          | { author_id: string; title: string; status: string; cover: string | null; published_at: string | null; updated_at: string; posts: number; replies: number; loves: number } | undefined;
        if (!a) throw missing("article");
        // An unpublished article is its author's alone (readArticle): its title stays off the card, which still names the row.
        const published = a.status === "published";
        return card(published ? `Article “${a.title}” by ${nameOf(db, a.author_id)}` : `An unpublished article by ${nameOf(db, a.author_id)}`, [
          { label: "Status", before: published ? `Published${a.published_at ? ` ${day(a.published_at)}` : ""}` : "Draft", after: "Removed" },
        ], { emails: "", notes: [
          !published && `Last changed ${a.updated_at}.`,
          revision("article", idOf(i.id, "article"), a.updated_at, a.status, a.title),
          a.posts > 0 && `Its feed post goes with it, with ${plural(a.replies, "reply", "replies")} and ${plural(a.loves, "love")}.`,
          a.cover && "Its cover image is deleted.",
          "It can’t be brought back.",
          NO_EMAIL,
        ] });
      },
    },
  }),

  remove_guestbook_note: write("members", "Remove a Guestbook note", `{ id: the note's number }`, (c, i) => adminRemoveGuestbookNote(c, i), {
    destructive: true,
    card: {
      rehearse: true,
      keys: ["id"],
      describe: (c, i) => {
        const { db } = c;
        if (typeof i.id !== "number" || !Number.isSafeInteger(i.id) || i.id < 1) throw bad("note");
        const n = db.prepare("select owner_id, writer_id, body, status, created_at from guestbook_notes where id = ?").get(i.id) as
          | { owner_id: string; writer_id: string; body: string; status: string; created_at: string } | undefined;
        if (!n) throw missing("Guestbook note");
        // Its words only where her Guestbook shows them to this admin.
        const page = catalogueOf(db, n.owner_id);
        const shown = page !== null && !!guestbook(c, String(page))?.notes.some((note) => note.id === i.id);
        return card(`Guestbook note on ${nameOf(db, n.owner_id)}’s page, written by ${nameOf(db, n.writer_id)}, ${day(n.created_at)}`, [
          { label: "Note", before: shown ? n.body : unseen(n.status === "approved" ? "her Guestbook doesn’t show it to admins." : "she hasn’t approved it, so only she and its writer read it."), after: "Removed" },
          { label: "Its state", before: n.status, after: "Removed" },
        ], { emails: "", notes: [
          `Written ${n.created_at}.`,
          // A deleted note's number can be given to the next one: the mark names this row, its words included.
          revision("guestbook", i.id, n.writer_id, n.created_at, n.body),
          "It can’t be brought back.",
          NO_EMAIL,
        ] });
      },
    },
  }),

  remove_market_item: write("members", "Take down a member's market listing", `{ id: the listing's number }`, (c, i) => removeMarketItem(c, confirmed(i)), {
    destructive: true,
    card: {
      rehearse: true,
      keys: ["id"],
      describe: (c, i) => {
        const { db } = c;
        if (typeof i.id !== "number" || !Number.isSafeInteger(i.id)) throw bad("listing");
        const l = db.prepare("select user_id, kind, title, details, price, ends_on, updated_at from market_items where id = ?").get(i.id) as
          | { user_id: string; kind: MarketKind; title: string; details: string; price: string; ends_on: string | null; updated_at: string } | undefined;
        if (!l) throw missing("listing");
        // Its words only where her My market tab shows them to this admin.
        const page = catalogueOf(db, l.user_id);
        const shown = page !== null && !!marketTab(c, String(page))?.items.some((item) => item.id === i.id);
        return card(`Market listing by ${nameOf(db, l.user_id)}`, [
          { label: KIND_LABELS[l.kind] ?? l.kind, before: shown ? `${l.title}${l.price ? `, ${l.price}` : ""}${l.ends_on ? `, until ${l.ends_on}` : ""}` : unseen("her My market tab doesn’t show it to admins."), after: "Removed" },
          ...(shown && l.details ? [{ label: "Details", before: l.details, after: "Removed" }] : []),
        ], { emails: "", notes: [
          revision("market", i.id as number, l.updated_at),
          "It can’t be brought back: she can list it again herself.",
          NO_EMAIL,
        ] });
      },
    },
  }),

  set_weekly_question: write("members", "Set the weekly Lexicon question", `{ week: "YYYY-MM-DD" (a Monday, this week or later), question, tab?: ${WEEKLY_TABS.map((t) => `"${t}"`).join(" | ")} (the profile tab whose visibility her answer follows; "fun" when left out), choices?: [up to 4 one-tap answers, or none for a short written answer] } (a question members have answered can't change)`,
    (c, i) => setWeeklyQuestion(c, i), {
      notifies: true,
      card: {
        rehearse: true,
        keys: ["week", "question", "tab", "choices"],
        // The save itself, rolled back (its own rules refused anything it would refuse before this card is made): the
        // row it leaves is the card's "after", as the page would store it.
        describe: (c, i) => {
          const week = String(i.week);
          const before = questionRow(c.db, week);
          const after = tx(c.db, () => {
            setWeeklyQuestion(c, i);
            return questionRow(c.db, week)!;
          }, "rollback");
          const waiting = before ? waitingMails(c.db, week) : 0;
          const on = weeklyEmailOn();
          return card(weekOfQuestion(week), [
            { label: "Question", ...(before ? { before: before.question } : {}), after: after.question },
            { label: "Tab her answer follows", ...(before ? { before: tabLabel(before.tab) } : {}), after: tabLabel(after.tab) },
            { label: "Choices", ...(before ? { before: choicesText(before) } : {}), after: choicesText(after) },
          ], {
            emails: on ? "Approved members owed the Monday email who haven’t answered: this question, by the hourly sweep in its week (from Monday 9:00, New York time)" : "",
            notes: [
              !on && "The Monday email is off: nobody is emailed, and members see the question on /account and in the feed in its week.",
              waiting > 0 && `${plural(waiting, "Monday email")} still waiting with the old wording ${waiting === 1 ? "is" : "are"} withdrawn; the next sweep sends the new one.`,
              "Once a member answers, it can’t change.",
            ],
          });
        },
      },
      undo: (c, i) => {
        const week = String(i.week);
        const before = questionRow(c.db, week);
        // A new question has no undo: by then members may have answered it, and removing it would take their answers.
        if (!before) return null;
        // As setWeeklyQuestion stores it: one trimmed line each, "fun" when no tab is sent, blank choices dropped.
        const line = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : v);
        const choices = (Array.isArray(i.choices) ? i.choices : []).map(line).filter(Boolean);
        const same = before.question === line(i.question) && before.tab === (i.tab ?? "fun") && JSON.stringify(choicesOf(before.choices)) === JSON.stringify(choices);
        return same ? null : { operation: "set_weekly_question", input: { week, question: before.question, tab: before.tab, choices: choicesOf(before.choices) } };
      },
    }),

  remove_weekly_question: write("members", "Remove a weekly question and its answers", `{ week: "YYYY-MM-DD" }`, (c, i) => removeWeeklyQuestion(c, confirmed(i)), {
    destructive: true,
    card: {
      rehearse: true,
      keys: ["week"],
      describe: ({ db }, i) => {
        if (typeof i.week !== "string") throw bad("week");
        const q = questionRow(db, i.week);
        if (!q) throw missing("weekly question");
        const answers = answersTo(db, i.week);
        const waiting = waitingMails(db, i.week);
        return card(weekOfQuestion(i.week), [
          { label: "Question", before: q.question, after: "Removed" },
          { label: "Answers", before: String(answers), after: "Removed" },
        ], { emails: "", notes: [
          answers > 0 ? `${plural(answers, "member’s answer", "members’ answers")} ${answers === 1 ? "goes" : "go"} with it, from the feed and from their profiles.` : "Nobody has answered it.",
          waiting > 0 && `${plural(waiting, "Monday email")} still waiting ${waiting === 1 ? "is" : "are"} withdrawn.`,
          "It can’t be brought back.",
          NO_EMAIL,
        ] });
      },
    },
  }),

  remove_weekly_answer: write("members", "Remove a member's weekly answer", `{ week: "YYYY-MM-DD", slug: her page's address, as "rosa-member-12" (its catalogue number is what counts) }`,
    (c, i) => removeWeeklyAnswer(c, confirmed(i)), {
      destructive: true,
      card: {
        rehearse: true,
        keys: ["week", "slug"],
        describe: (c, i) => {
          const { db } = c;
          if (typeof i.week !== "string" || typeof i.slug !== "string") throw bad("answer");
          const n = catalogueFromSlug(i.slug);
          const owner = n === null ? undefined : db.prepare("select id, status, directory_visible as listed, neighborhood from profiles where catalogue_number = ?").get(n) as
            | { id: string; status: string; listed: number; neighborhood: string | null } | undefined;
          const a = owner && db.prepare("select w.answer, w.answered_at, q.question, q.tab from weekly_answers w join weekly_questions q on q.week = w.week where w.week = ? and w.user_id = ?").get(i.week, owner.id) as
            | { answer: string; answered_at: string; question: string; tab: WeeklyTab } | undefined;
          if (!owner || !a) throw missing("answer");
          // Her answer is read as the feed and her profile read it: a listed member's, under her setting for the question's tab.
          const setting = (db.prepare("select visibility from lexicon_tabs where user_id = ? and tab = ?").get(owner.id, a.tab) as { visibility: Visibility } | undefined)?.visibility
            ?? TABS.find((t) => t.id === a.tab)!.defaultVisibility;
          const me = c.actor!.id;
          const mine = (db.prepare("select neighborhood from profiles where id = ?").get(me) as { neighborhood: string | null } | undefined)?.neighborhood;
          const shown = owner.status === "approved" && owner.listed === 1
            && canSee({ id: me, admin: true, con: mine ? conOf(mine) : undefined, reach: () => true }, { id: owner.id, con: owner.neighborhood ? conOf(owner.neighborhood) : undefined }, setting);
          return card(`${memberLabel(memberRow(db, owner.id))}, her answer for the week of ${i.week}`, [
            { label: "Answer", before: shown ? a.answer : unseen(`she keeps her “${tabLabel(a.tab)}” answers from admins, or isn’t listed.`), after: "Removed" },
          ], { emails: "", notes: [
            `The question: “${a.question}”`,
            revision("weekly", owner.id, i.week, a.answered_at),
            "It goes from the feed and from her profile. If it is this week’s question, she may answer it again.",
            NO_EMAIL,
          ] });
        },
      },
    }),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const MEMBERS_PENDING: Record<string, string> = {};
