// Eve's community operations: the feed, articles, the weekly question's answers, Guestbook notes and market listings
// read across the club, each only as the site shows it to an admin, and an introduction made only on her Confirm.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { createPost, deletePost, reply } from "@/features/feed/feed.server";
import { publishArticle, saveArticle } from "@/features/articles/articles.server";
import { addWeeks, mondayOf } from "@/features/weekly/weekly";
import { EVE_OPERATIONS } from "../catalog.server";
import { decideProposal, listProposals, propose, resetWriteLimits, shapeRead } from "../eve.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ROSA, PIA, DORA] = ["a", "c", "d", "e"].map(id) as [string, string, string, string];
let db: DB;
const as = (who: string): Ctx => ({ db, actor: { id: who, email: `${who}@x.test` } });
const run = (sql: string, ...values: (string | number | null)[]) => db.prepare(sql).run(...values);
const count = (table: string) => (db.prepare(`select count(*) as n from ${table}`).get() as { n: number }).n;
const ask = async <T,>(name: string, input: unknown = {}) => await EVE_OPERATIONS[name]!.run(as(ADMIN), input) as T;
const cardFor = async (operation: string, input: unknown) => {
  const { proposalId } = await propose(as(ADMIN), operation, input);
  return (await listProposals(as(ADMIN))).find((card) => card.id === proposalId)!;
};

beforeEach(() => {
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-eve-community-")));
  resetWriteLimits();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  ([[ADMIN, "Ada Admin", 11], [ROSA, "Rosa Petrović", 12], [PIA, "Pia Writer", 13], [DORA, "Dora Lane", 14]] as const).forEach(([who, name, n]) => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now, now);
    run("update profiles set status = 'approved', directory_visible = 1, full_name = ?, neighborhood = 'Astoria', tier = 'business', catalogue_number = ? where id = ?", name, n, who);
  });
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
});
afterEach(() => vi.unstubAllEnvs());

describe("the feed", () => {
  const post = (who: string, body: string, at?: string) => {
    const made = createPost(as(who), { kind: "update", body, photos: [] }).id;
    if (at) run("update feed_posts set created_at = ? where id = ?", at, made);
    return made;
  };
  const bodies = async (input: unknown) => (await ask<{ posts: { body: string }[] }>("read_feed", input)).posts.map((p) => p.body);

  it("get_post reads one post with its replies, and a post that isn't there is a 404", async () => {
    const p = post(ROSA, "Who makes bud vases?");
    reply(as(PIA), { postId: p, body: "I do" });
    expect(await ask("get_post", { id: p })).toMatchObject({ id: p, body: "Who makes bud vases?", author: { name: "Rosa Petrović" }, replies: [{ body: "I do", author: { name: "Pia Writer" } }] });
    expect(() => EVE_OPERATIONS.get_post!.run(as(ADMIN), { id: "never" })).toThrow(expect.objectContaining({ status: 404 }));
  });

  it("read_feed searches by author, words and day before it pages, so an old post is found past the first page", async () => {
    post(ROSA, "A kiln for sale", "2026-03-02T15:00:00.000Z");
    const asked = post(PIA, "Any studio tips?", "2026-03-03T03:30:00.000Z");
    reply(as(ROSA), { postId: asked, body: "Try the KILN room" });
    for (let i = 0; i < 25; i++) post(DORA, `Hello ${i}`, `2026-04-01T10:00:${String(i).padStart(2, "0")}.000Z`);
    expect(await bodies({})).not.toContain("A kiln for sale");
    expect(await bodies({ words: "kiln" })).toEqual(["Any studio tips?", "A kiln for sale"]);
    expect(await bodies({ author: "petrovic", words: "kiln" })).toEqual(["A kiln for sale"]);
    // 03:30 UTC on 3 March is still 2 March in New York.
    expect(await bodies({ from: "2026-03-02", until: "2026-03-02" })).toEqual(["Any studio tips?", "A kiln for sale"]);
    expect(await bodies({ until: "2026-03-01" })).toEqual([]);
    const first = await ask<{ posts: unknown[]; next: string }>("read_feed", { author: "Dora" });
    expect(first.posts).toHaveLength(20);
    expect(await bodies({ author: "Dora", cursor: first.next })).toHaveLength(5);
    for (const from of ["yesterday", "2026-02-30", 5]) expect(() => EVE_OPERATIONS.read_feed!.run(as(ADMIN), { from })).toThrow("Invalid date.");
  });

  it("a search never turns up a post for the words of someone no longer in", async () => {
    const p = post(ROSA, "Hello");
    reply(as(PIA), { postId: p, body: "secretword" });
    run("update profiles set status = 'declined' where id = ?", PIA);
    expect(await bodies({ words: "secretword" })).toEqual([]);
  });

  it("delete_post refuses an article's post when it is proposed, and names remove_article with the article's id", async () => {
    const { id: article } = saveArticle(as(ROSA), { title: "On glazing", body: "Slowly." });
    publishArticle(as(ROSA), { id: article });
    const { id: p } = db.prepare("select id from feed_posts where article_id = ?").get(article) as { id: string };
    await expect(propose(as(ADMIN), "delete_post", { id: p })).rejects.toMatchObject({ status: 409, message: expect.stringContaining(`remove_article with id “${article}”`) });
    expect(await listProposals(as(ADMIN))).toEqual([]);
    expect(() => deletePost(as(ADMIN), { id: p })).toThrow(/article’s/);
  });

  it("a post and a reply deleted through Eve are one audit row each, marked as hers", async () => {
    const p = post(ROSA, "Hello");
    const [r] = reply(as(PIA), { postId: p, body: "Hi" });
    for (const [operation, target] of [["delete_reply", r!.id], ["delete_post", p]] as const) {
      const card = await cardFor(operation, { id: target });
      expect(await decideProposal(as(ADMIN), card.id, "confirm", card.seen)).toMatchObject({ ok: true });
    }
    const rows = db.prepare("select actor_id, kind, subject_id, detail from audit_log where kind like 'feed.%' order by id").all() as { actor_id: string; kind: string; subject_id: string; detail: string }[];
    expect(rows.map((row) => [row.actor_id, row.kind, row.subject_id])).toEqual([[ADMIN, "feed.reply_removed", r!.id], [ADMIN, "feed.post_removed", p]]);
    for (const row of rows) expect(JSON.parse(row.detail)).toMatchObject({ via: "eve" });
  });
});

describe("list_articles", () => {
  it("lists published articles only, newest first, with the id remove_article takes, searched and read on from an offset", async () => {
    const write = (who: string, title: string, body: string, at: string | null) => {
      const { id: article } = saveArticle(as(who), { title, body });
      if (at) { publishArticle(as(who), { id: article }); run("update articles set published_at = ? where id = ?", at, article); }
      return article;
    };
    const old = write(ROSA, "On glazing", "Slowly, with celadon.", "2026-03-01T12:00:00.000Z");
    const recent = write(PIA, "On bread", "Daily.", "2026-04-01T12:00:00.000Z");
    write(PIA, "A secret draft", "celadon", null);
    write(DORA, "Gone with her", "celadon", "2026-05-01T12:00:00.000Z");
    run("update profiles set status = 'declined' where id = ?", DORA);
    type List = { total: number; articles: { id: string; title: string; author: { id: string; name: string } }[] };
    const all = await ask<List>("list_articles");
    expect(all.total).toBe(2);
    expect(all.articles.map((a) => [a.id, a.author.name])).toEqual([[recent, "Pia Writer"], [old, "Rosa Petrović"]]);
    expect((await ask<List>("list_articles", { query: "CELADON" })).articles.map((a) => a.id)).toEqual([old]);
    expect((await ask<List>("list_articles", { query: "pia" })).articles.map((a) => a.id)).toEqual([recent]);
    expect(await ask<List>("list_articles", { offset: 1 })).toMatchObject({ total: 2, articles: [{ id: old }] });
    expect(await cardFor("remove_article", { id: all.articles[0]!.id })).toMatchObject({ target: expect.stringContaining("On bread") });
    expect(() => EVE_OPERATIONS.list_articles!.run(as(ADMIN), { offset: -1 })).toThrow("Invalid offset.");
  });
});

describe("list_weekly_answers", () => {
  type Week = { week: string; question: string; answers: { name: string; slug: string; answer: string }[] };
  const answer = (week: string, who: string, text: string) => run("insert into weekly_answers (week, user_id, answer, answered_at) values (?, ?, ?, ?)", week, who, text, `2026-12-0${who.slice(-1) === "c" ? 1 : 2}T10:00:00.000Z`);

  it("gives a week's answers under each member's own visibility, never one she hides or an unlisted member's", async () => {
    const now = mondayOf(), past = addWeeks(now, -2);
    for (const [week, question] of [[now, "What are you reading?"], [past, "Best bagel?"]] as const) run("insert into weekly_questions (week, question, tab) values (?, ?, 'fun')", week, question);
    answer(now, ROSA, "Middlemarch"); answer(now, PIA, "pia-hides-this"); answer(now, DORA, "dora-is-unlisted"); answer(now, ADMIN, "ada-hides-this");
    answer(past, ROSA, "Sesame");
    for (const who of [PIA, ADMIN]) run("insert into lexicon_tabs (user_id, tab, visibility) values (?, 'fun', 'hidden')", who);
    run("update profiles set directory_visible = 0 where id = ?", DORA);
    const shown = await ask<Week>("list_weekly_answers");
    expect(shown).toMatchObject({ week: now, question: "What are you reading?" });
    expect(shown.answers.map((a) => [a.name, a.answer])).toEqual([["Rosa Petrović", "Middlemarch"]]);
    expect(JSON.stringify(shown)).not.toMatch(/hides-this|unlisted/);
    expect((await ask<Week>("list_weekly_answers", { week: past })).answers.map((a) => a.answer)).toEqual(["Sesame"]);
    // The slug is the one remove_weekly_answer takes.
    expect((await cardFor("remove_weekly_answer", { week: now, slug: shown.answers[0]!.slug })).rows[0]).toMatchObject({ before: "Middlemarch" });
    // The admin's own, once she shows it.
    run("delete from lexicon_tabs where user_id = ?", ADMIN);
    expect((await ask<Week>("list_weekly_answers")).answers.map((a) => a.name).sort()).toEqual(["Ada Admin", "Rosa Petrović"]);
  });

  it("refuses a day that is no Monday and a week with no question", () => {
    expect(() => EVE_OPERATIONS.list_weekly_answers!.run(as(ADMIN), { week: "2026-12-08" })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => EVE_OPERATIONS.list_weekly_answers!.run(as(ADMIN), {})).toThrow(expect.objectContaining({ status: 404 }));
  });
});

describe("the Guestbook and the market across the club", () => {
  it("list_recent_guestbook_notes gives only what the pages show: approved notes, on pages she hasn't hidden", async () => {
    const note = (owner: string, writer: string, body: string, status: string, at: string) =>
      run("insert into guestbook_notes (owner_id, writer_id, body, status, created_at) values (?, ?, ?, ?, ?)", owner, writer, body, status, at);
    note(ROSA, PIA, "Lovely bowls", "approved", "2026-12-01T10:00:00.000Z");
    note(ROSA, DORA, "waiting-note", "pending", "2026-12-02T10:00:00.000Z");
    note(DORA, PIA, "Thank you", "approved", "2026-12-03T10:00:00.000Z");
    note(PIA, ROSA, "on-a-hidden-page", "approved", "2026-12-04T10:00:00.000Z");
    note(ADMIN, ROSA, "on-the-admins-hidden-page", "approved", "2026-12-05T10:00:00.000Z");
    run("update profiles set guestbook_visibility = 'hidden' where id in (?, ?)", PIA, ADMIN);
    const notes = await ask<{ id: number; body: string; writer: { name: string }; page: { id: string; name: string } }[]>("list_recent_guestbook_notes");
    expect(notes.map((n) => [n.body, n.writer.name, n.page.name])).toEqual([["Thank you", "Pia Writer", "Dora Lane"], ["Lovely bowls", "Pia Writer", "Rosa Petrović"]]);
    expect((await cardFor("remove_guestbook_note", { id: notes[0]!.id })).rows[0]).toMatchObject({ before: "Thank you" });
    run("update profiles set directory_visible = 0 where id = ?", DORA);
    run("update profiles set tier = 'guest' where id = ?", ROSA);
    expect(await ask("list_recent_guestbook_notes")).toEqual([]);
  });

  it("list_market_listings gives only what the pages show: no hidden tab, ended offer or offer her tier doesn't carry", async () => {
    const list = (who: string, kind: string, title: string, ends: string | null = null) => run("insert into market_items (user_id, kind, title, details, price, ends_on) values (?, ?, ?, '', '', ?)", who, kind, title, ends);
    list(ROSA, "sell", "A kiln");
    list(ROSA, "offer", "ended-offer", "2020-01-01");
    list(DORA, "offer", "a-members-offer");
    list(DORA, "give", "Moving boxes");
    list(PIA, "sell", "on-a-hidden-tab");
    list(ADMIN, "offer", "the-admins-ended-offer", "2020-01-01");
    list(ADMIN, "swap", "Novels");
    run("update profiles set tier = 'member' where id = ?", DORA);
    run("update profiles set market_visibility = 'hidden' where id = ?", PIA);
    const titles = async () => (await ask<{ title: string; member: { name: string } }[]>("list_market_listings")).map((i) => [i.title, i.member.name]);
    expect(await titles()).toEqual([["Novels", "Ada Admin"], ["Moving boxes", "Dora Lane"], ["A kiln", "Rosa Petrović"]]);
    run("update profiles set market_visibility = 'hidden' where id = ?", ADMIN);
    run("update profiles set directory_visible = 0 where id = ?", DORA);
    expect(await titles()).toEqual([["A kiln", "Rosa Petrović"]]);
    expect(shapeRead(await ask("list_market_listings"), { query: "rosa kiln" })).toMatchObject({ total: 1, items: [{ title: "A kiln" }] });
  });
});

describe("introduce_members", () => {
  const PAIR = { a: 12, b: 13, note: "You both\nlove clay" };

  it("shows both members, the note and the email each gets, sends nothing before Confirm, then introduces them as the admin", async () => {
    run("update profiles set tier = 'guest', neighborhood = 'Greenpoint' where id = ?", PIA); // a Guest elsewhere opens no page of Rosa's
    const card = await cardFor("introduce_members", PAIR);
    const [rosa, pia] = [`Rosa Petrović <${ROSA}@x.test>`, `Pia Writer <${PIA}@x.test>`];
    expect(card).toMatchObject({ target: `${rosa} and ${pia}`, notifies: true, destructive: false, emails: `${rosa} and ${pia}, one email each` });
    expect(card.rows.slice(0, 2)).toEqual([{ label: "Introduced by", after: "Ada Admin" }, { label: "Your note", after: "You both love clay" }]);
    expect(card.rows.slice(2).map((r) => r.label)).toEqual([`Email to ${rosa}`, `Email to ${pia}`]);
    expect([count("outbox"), count("referrals")]).toEqual([0, 0]);

    expect(await decideProposal(as(ADMIN), card.id, "confirm", card.seen)).toMatchObject({ ok: true, outcome: { ok: true, text: expect.stringContaining("queued") } });
    const mails = db.prepare("select recipient, subject, body from outbox order by id").all() as { recipient: string; subject: string; body: string }[];
    expect(mails.map((m) => m.recipient)).toEqual([`${ROSA}@x.test`, `${PIA}@x.test`]);
    // What each was sent is what the card said, down to the links a Guest's copy leaves out; only her own unsubscribe line follows.
    mails.forEach((m, i) => expect(`${m.subject}\n\n${m.body}`.startsWith(card.rows[2 + i]!.after)).toBe(true));
    expect(card.rows[2]!.after).toContain("https://club.test/members/");
    expect(card.rows[3]!.after).not.toContain("/members/");
    expect(db.prepare("select introducer_id, member_a_id, member_b_id from referrals").all()).toEqual([{ introducer_id: ADMIN, member_a_id: ROSA, member_b_id: PIA }]);
  });

  it("has no card where the site refuses: the same pair again, someone unlisted, herself, or emails turned off", async () => {
    const refused = (input: unknown, why: string) => expect(propose(as(ADMIN), "introduce_members", input)).rejects.toThrow(why);
    await refused({ ...PAIR, b: 12 }, "Pick two different members");
    await refused({ ...PAIR, b: 11 }, "You can’t introduce yourself");
    await refused({ ...PAIR, by: ROSA }, "This change doesn’t take “by”.");
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'messages', 'off', 1)", DORA);
    await refused({ a: 12, b: 14 }, "isn’t taking introductions");
    run("update profiles set directory_visible = 0 where id = ?", DORA);
    await refused({ a: 12, b: 14 }, "We couldn’t find that member");
    const card = await cardFor("introduce_members", PAIR);
    await decideProposal(as(ADMIN), card.id, "confirm", card.seen);
    await refused({ a: 13, b: 12 }, "introduced to each other recently");
    expect(count("referrals")).toBe(1);
  });
});
