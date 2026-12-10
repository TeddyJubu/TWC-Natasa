// Eve's Members operations (TWCN-20): badges, Stars of the Month, the Monday highlight, articles, Guestbook notes,
// market listings and the weekly question. Each runs the admin page's own function only after her Confirm on a card
// read from the database, is recorded as made through Eve, and can be undone where the page can undo it.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { monthOf } from "@/features/articles/articles.server";
import { clubMonth } from "@/features/badges/rules";
import { saveLexicon } from "@/features/lexicon/lexicon.server";
import { removeMarketItem } from "@/features/market/market.server";
import { addWeeks, mondayOf } from "@/features/weekly/weekly";
import { EVE_OPERATIONS } from "../catalog.server";
import { CARD_CHANGED, decideProposal, listProposals, propose, resetWriteLimits, type ProposalCard } from "../eve.server";
import { MEMBER_OPS, MEMBERS_PENDING } from "./members.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-00000000000c";
const PIA = "00000000-0000-4000-8000-00000000000d";
const DORA = "00000000-0000-4000-8000-00000000000e";
const ROSA_LABEL = "Member: Rosa Member <rosa@x.test>";

let db: DB;
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const run = (sql: string, ...values: (string | number | null)[]) => db.prepare(sql).run(...values);
const one = <T,>(sql: string, ...values: (string | number | null)[]) => db.prepare(sql).get(...values) as T | undefined;
const stored = () => JSON.stringify((db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> 'eve_proposals' order by name").all() as { name: string }[])
  .map(({ name }) => [name, db.prepare(`select * from "${name}"`).all()]));
/** The card an admin would see for one proposed change. Making it, rehearsal included, leaves every table as it was. */
const cardFor = async (operation: string, input: unknown): Promise<ProposalCard> => {
  const before = stored();
  const { proposalId } = await propose(ctx(), operation, input);
  expect(stored()).toBe(before);
  return (await listProposals(ctx())).find((card) => card.id === proposalId)!;
};
const confirm = (card: ProposalCard) => decideProposal(ctx(), card.id, "confirm", card.seen);
/** The page's own audit rows of `kind`, each marked as made through Eve by this proposal, and Eve's own record of it. */
function audited(kind: string, proposal: string): Record<string, unknown>[] {
  const own = (db.prepare("select actor_id, detail from audit_log where kind = ?").all(kind) as { actor_id: string; detail: string }[]);
  expect(own.length).toBeGreaterThan(0);
  const details = own.map((row) => {
    expect(row.actor_id).toBe(ADMIN);
    return JSON.parse(row.detail) as Record<string, unknown>;
  });
  for (const detail of details) expect(detail).toMatchObject({ via: "eve", proposal });
  expect(one("select actor_id from audit_log where kind = 'eve.confirmed' and subject_id = ?", proposal)).toEqual({ actor_id: ADMIN });
  return details;
}
/** Undo, then the card of the change it prepared. */
const undoOf = async (card: ProposalCard): Promise<ProposalCard> => {
  const { proposalId } = await decideProposal(ctx(), card.id, "undo");
  return (await listProposals(ctx())).find((p) => p.id === proposalId)!;
};
const refused = (operation: string, input: unknown, status: number) => expect(propose(ctx(), operation, input)).rejects.toMatchObject({ status });

beforeEach(() => {
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-eve-members-")));
  resetWriteLimits();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const [id, email, name] of [[ADMIN, "admin@x.test", "Ada"], [ROSA, "rosa@x.test", "Rosa"], [PIA, "pia@x.test", "Pia"], [DORA, "dora@x.test", "Dora"]]) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, id, name, email, now, now);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  // Rosa: a listed Member with a full star, so she may be a Monday highlight.
  run("update profiles set status = 'approved', directory_visible = 1, full_name = 'Rosa Member', neighborhood = 'Astoria', role_title = 'Ceramicist', business = 'Clay Co', avatar_path = ?, tier = 'member', member_since = '2026-06-01T00:00:00Z', catalogue_number = 12 where id = ?", `${ROSA}/a.webp`, ROSA);
  saveLexicon({ db, actor: { id: ROSA, email: "rosa@x.test" } }, { answers: {
    grew_up: { kind: "place", place: "Belgrade", country: "Serbia" }, live_now: { kind: "place", place: "Astoria", country: "USA" },
    first_job: { kind: "line", text: "Barista" }, what_i_do: { kind: "line", text: "I make bowls" }, project: { kind: "line", text: "A kiln" },
    spot: { kind: "name", name: "The park" }, book: { kind: "title", title: "Middlemarch" }, screen: { kind: "title", title: "Fleabag" },
    looking_for: { kind: "line", text: "A studio" },
  } });
  run("update profiles set status = 'approved', full_name = 'Pia Writer', catalogue_number = 13 where id = ?", PIA);
  run("update profiles set status = 'pending', full_name = 'Dora Pending' where id = ?", DORA);
});
afterEach(() => vi.unstubAllEnvs());

describe("the Members area", () => {
  it("has an operation for every admin action it lists, none left pending", () => {
    expect(MEMBERS_PENDING).toEqual({});
  });

  it("flags each write as the page's action is: removals can't be undone, the weekly question reaches members", () => {
    const flags = Object.fromEntries(Object.entries(MEMBER_OPS).filter(([, op]) => op.kind === "write").map(([name, op]) => [name, [!!op.destructive, !!op.notifies, !!op.undo]]));
    expect(flags).toEqual({
      set_awarded_badge: [false, false, true], set_star_of_the_month: [false, false, true],
      pick_monday_highlight: [false, false, true], clear_monday_highlight: [false, false, true],
      lift_article_limit: [false, false, false], remove_article: [true, false, false],
      remove_guestbook_note: [true, false, false], remove_market_item: [true, false, false],
      set_weekly_question: [false, true, true], remove_weekly_question: [true, false, false], remove_weekly_answer: [true, false, false],
    });
    // Only a synchronous database write is rehearsed: removing an article also deletes its cover file.
    expect(EVE_OPERATIONS.remove_article!.rehearse).toBeUndefined();
  });

  it.each(Object.keys(MEMBER_OPS).filter((name) => MEMBER_OPS[name]!.kind === "write"))("%s refuses a key it doesn't take, the page's confirmation included", async (name) => {
    await expect(propose(ctx(), name, { confirm: true })).rejects.toMatchObject({ status: 400, message: "This change doesn’t take “confirm”." });
    await expect(propose(ctx(), name, { note: "x" })).rejects.toMatchObject({ status: 400 });
    expect(EVE_OPERATIONS[name]!.keys).not.toContain("confirm");
  });
});

describe("set_awarded_badge", () => {
  it("names the member and the badge as it is now and after, gives it through the page's function, and takes it back on Undo", async () => {
    const shown = await cardFor("set_awarded_badge", { id: ROSA, badge: "host", awarded: true });
    expect(shown).toMatchObject({ target: ROSA_LABEL, rows: [{ label: "Host", before: "No", after: "Yes" }], emails: "", destructive: false, notifies: false });
    expect(await confirm(shown)).toMatchObject({ ok: true, undo: true });
    expect(one("select awarded_by from member_badges where user_id = ? and badge = 'host'", ROSA)).toEqual({ awarded_by: ADMIN });
    expect(audited("member.badge", shown.id)).toEqual([expect.objectContaining({ badge: "host", awarded: true })]);
    const undo = await undoOf(shown);
    expect(undo).toMatchObject({ label: "Give or take back an awarded badge", target: ROSA_LABEL, rows: [{ label: "Host", before: "Yes", after: "No" }] });
    expect(await confirm(undo)).toMatchObject({ ok: true });
    expect(one("select 1 from member_badges where user_id = ?", ROSA)).toBeUndefined();
  });

  it("gets no card for a member who isn't there or isn't approved, or a badge the app computes", async () => {
    // As the page refuses it: giving one to nobody is the approved-member rule, taking one from nobody has no card.
    await refused("set_awarded_badge", { id: "nobody", badge: "host", awarded: true }, 409);
    await refused("set_awarded_badge", { id: "nobody", badge: "host", awarded: false }, 404);
    await refused("set_awarded_badge", { id: DORA, badge: "host", awarded: true }, 409);
    await refused("set_awarded_badge", { id: ROSA, badge: "founding", awarded: true }, 400);
  });
});

describe("set_star_of_the_month", () => {
  it("shows the month's star now and after, sets it, and Undo puts back the star it replaced", async () => {
    const month = clubMonth();
    run("insert into star_of_the_month (month, user_id, set_by) values (?, ?, ?)", month, PIA, ADMIN);
    const shown = await cardFor("set_star_of_the_month", { month, id: ROSA });
    expect(shown).toMatchObject({ target: `Star of the Month, ${month}`, rows: [{ label: "Star", before: "Pia Writer <pia@x.test>", after: "Rosa Member <rosa@x.test>" }], emails: "" });
    expect(await confirm(shown)).toMatchObject({ ok: true, undo: true });
    expect(one("select user_id from star_of_the_month where month = ?", month)).toEqual({ user_id: ROSA });
    expect(audited("member.star_of_the_month", shown.id)).toEqual([expect.objectContaining({ month, from: PIA, to: ROSA })]);
    const undo = await undoOf(shown);
    expect(undo.rows).toEqual([{ label: "Star", before: "Rosa Member <rosa@x.test>", after: "Pia Writer <pia@x.test>" }]);
    expect(await confirm(undo)).toMatchObject({ ok: true });
    expect(one("select user_id from star_of_the_month where month = ?", month)).toEqual({ user_id: PIA });
  });

  it("clears a month, and Undo names her again", async () => {
    run("insert into star_of_the_month (month, user_id, set_by) values ('2027-03', ?, ?)", ROSA, ADMIN);
    const shown = await cardFor("set_star_of_the_month", { month: "2027-03", id: null });
    expect(shown.rows).toEqual([{ label: "Star", before: "Rosa Member <rosa@x.test>", after: "Nobody" }]);
    await confirm(shown);
    expect(one("select 1 from star_of_the_month where month = '2027-03'")).toBeUndefined();
    expect((await undoOf(shown)).rows).toEqual([{ label: "Star", before: "Nobody", after: "Rosa Member <rosa@x.test>" }]);
  });

  it("gets no card for a member who can't be a star, as the page refuses her, or a month that isn't one", async () => {
    await refused("set_star_of_the_month", { month: "2027-03", id: "nobody" }, 409);
    await refused("set_star_of_the_month", { month: "2027-03", id: DORA }, 409);
    await refused("set_star_of_the_month", { month: "2027-13", id: ROSA }, 400);
  });
});

describe("the Monday highlight", () => {
  const week = () => addWeeks(mondayOf(), 1);

  it("picks a member for a Monday, and Undo takes the pick back", async () => {
    const shown = await cardFor("pick_monday_highlight", { week: week(), member: ROSA });
    expect(shown).toMatchObject({ target: `Monday highlight, week of ${week()}`, rows: [{ label: "Picked", before: "Nobody", after: "Rosa Member <rosa@x.test>" }], emails: "" });
    expect(await confirm(shown)).toMatchObject({ ok: true, undo: true });
    expect(one("select member_id, picked_by from monday_highlights where week = ?", week())).toEqual({ member_id: ROSA, picked_by: ADMIN });
    expect(audited("highlight.picked", shown.id)).toEqual([expect.objectContaining({ week: week(), replaced: null })]);
    const undo = await undoOf(shown);
    expect(undo).toMatchObject({ label: "Take back a Monday highlight pick", rows: [{ label: "Picked", before: "Rosa Member <rosa@x.test>", after: "Nobody" }] });
    expect(await confirm(undo)).toMatchObject({ ok: true, undo: true });
    expect(one("select 1 from monday_highlights where week = ?", week())).toBeUndefined();
    expect(audited("highlight.cleared", undo.id)).toEqual([expect.objectContaining({ week: week() })]);
  });

  it("clears a pick, and Undo picks her again", async () => {
    run("insert into monday_highlights (week, member_id, picked_by) values (?, ?, ?)", week(), ROSA, ADMIN);
    const shown = await cardFor("clear_monday_highlight", { week: week() });
    expect(shown.rows).toEqual([{ label: "Picked", before: "Rosa Member <rosa@x.test>", after: "Nobody" }]);
    await confirm(shown);
    expect((await undoOf(shown)).rows).toEqual([{ label: "Picked", before: "Nobody", after: "Rosa Member <rosa@x.test>" }]);
  });

  it("gets no card for a member the page wouldn't pick, a Monday gone by, or a week with no pick to clear", async () => {
    await refused("pick_monday_highlight", { week: week(), member: PIA }, 409);
    await refused("pick_monday_highlight", { week: addWeeks(mondayOf(), -1), member: ROSA }, 400);
    await refused("pick_monday_highlight", { week: "2027-01-05", member: ROSA }, 400);
    await refused("clear_monday_highlight", { week: week() }, 404);
  });
});

describe("lift_article_limit", () => {
  it("shows this month's allowance now and after, and lifts it through the page's function", async () => {
    const shown = await cardFor("lift_article_limit", { memberId: ROSA });
    expect(shown).toMatchObject({ target: ROSA_LABEL, emails: "" });
    expect(shown.rows).toEqual([{ label: `Articles published in ${monthOf()}`, before: expect.stringMatching(/^0, /), after: "0, no limit" }]);
    const done = await confirm(shown);
    expect(done).toMatchObject({ ok: true });
    expect(done).not.toHaveProperty("undo");
    expect(one("select lifted_by from article_lifts where member_id = ? and month = ?", ROSA, monthOf())).toEqual({ lifted_by: ADMIN });
    audited("article.limit-lifted", shown.id);
  });

  it("gets no card for a member who isn't there", async () => {
    await refused("lift_article_limit", { memberId: "nobody" }, 404);
  });
});

describe("remove_article", () => {
  it("names the article, its author and status, and removes it with its feed post", async () => {
    run("insert into articles (id, author_id, slug, title, body, status, published_at, first_published_month) values ('art1', ?, 'kiln-notes', 'Kiln notes', 'Words', 'published', '2026-11-02T10:00:00Z', '2026-11')", ROSA);
    run("insert into feed_posts (id, author_id, kind, body, article_id) values ('post1', ?, 'update', 'Kiln notes', 'art1')", ROSA);
    const shown = await cardFor("remove_article", { id: "art1" });
    expect(shown).toMatchObject({ target: "Article “Kiln notes” by Rosa Member <rosa@x.test>", rows: [{ label: "Status", before: "Published 2026-11-02", after: "Removed" }], emails: "", destructive: true });
    expect(shown.notes).toContain("Its feed post goes with it, with 0 replies and 0 loves.");
    // A reply that comes in after the card changes what it would delete: the card the admin saw no longer stands.
    run("insert into feed_replies (id, post_id, author_id, body) values ('r1', 'post1', ?, 'Lovely piece')", PIA);
    await expect(confirm(shown)).rejects.toThrow(CARD_CHANGED);
    expect(one("select 1 from articles where id = 'art1'")).toEqual({ 1: 1 });
    const again = (await listProposals(ctx())).find((p) => p.id === shown.id)!;
    expect(again.notes).toContain("Its feed post goes with it, with 1 reply and 0 loves.");
    expect(await confirm(again)).toMatchObject({ ok: true });
    expect(one("select 1 from articles where id = 'art1'")).toBeUndefined();
    expect(one("select 1 from feed_posts where id = 'post1'")).toBeUndefined();
    expect(audited("article.removed", shown.id)).toEqual([expect.objectContaining({ author: ROSA, status: "published" })]);
  });

  it("keeps an unpublished article's title off the card, and still names the exact row", async () => {
    run("insert into articles (id, author_id, slug, title, body, status, updated_at) values ('art2', ?, 'secret-draft', 'My private retitled draft', 'Words', 'draft', '2026-12-01T09:30:12.345Z')", ROSA);
    const shown = await cardFor("remove_article", { id: "art2" });
    expect(shown).toMatchObject({ target: "An unpublished article by Rosa Member <rosa@x.test>", rows: [{ label: "Status", before: "Draft", after: "Removed" }] });
    expect(shown.notes).toContain("Last changed 2026-12-01T09:30:12.345Z.");
    expect(JSON.stringify(shown)).not.toContain("My private retitled draft");
    // Retitled after the card: the card no longer stands, and still doesn't show the new title.
    run("update articles set title = 'Another private title', updated_at = '2026-12-01T09:31:00.000Z' where id = 'art2'");
    await expect(confirm(shown)).rejects.toThrow(CARD_CHANGED);
    expect(one("select 1 from articles where id = 'art2'")).toEqual({ 1: 1 });
    const again = (await listProposals(ctx())).find((p) => p.id === shown.id)!;
    expect(JSON.stringify(again)).not.toContain("Another private title");
    expect(await confirm(again)).toMatchObject({ ok: true });
    expect(one("select 1 from articles where id = 'art2'")).toBeUndefined();
  });

  it("gets no card for an article that isn't there", async () => {
    await refused("remove_article", { id: "gone" }, 404);
  });
});

describe("remove_guestbook_note", () => {
  it("names whose page it is on, who wrote it and the note, and removes it", async () => {
    const id = Number(run("insert into guestbook_notes (owner_id, writer_id, body, status) values (?, ?, 'Lovely evening at the kiln', 'approved')", ROSA, PIA).lastInsertRowid);
    const shown = await cardFor("remove_guestbook_note", { id });
    expect(shown.target).toMatch(/^Guestbook note on Rosa Member <rosa@x\.test>’s page, written by Pia Writer <pia@x\.test>, \d{4}-\d{2}-\d{2}$/);
    expect(shown).toMatchObject({ rows: [{ label: "Note", before: "Lovely evening at the kiln", after: "Removed" }, { label: "Its state", before: "approved", after: "Removed" }], emails: "", destructive: true });
    expect(await confirm(shown)).toMatchObject({ ok: true });
    expect(one("select 1 from guestbook_notes where id = ?", id)).toBeUndefined();
    expect(audited("guestbook.remove", shown.id)).toEqual([expect.objectContaining({ owner: ROSA, writer: PIA })]);
  });

  it("keeps the words of a note her Guestbook doesn't show admins off the card, and still names it", async () => {
    const id = Number(run("insert into guestbook_notes (owner_id, writer_id, body, status) values (?, ?, 'Private words', 'pending')", ROSA, PIA).lastInsertRowid);
    const shown = await cardFor("remove_guestbook_note", { id });
    expect(shown.rows[0]).toEqual({ label: "Note", before: "Not shown: she hasn’t approved it, so only she and its writer read it.", after: "Removed" });
    expect(JSON.stringify(shown)).not.toContain("Private words");
    expect(await confirm(shown)).toMatchObject({ ok: true });
    expect(one("select 1 from guestbook_notes where id = ?", id)).toBeUndefined();
  });

  it("refuses a card whose note was replaced by another that took its number", async () => {
    const id = Number(run("insert into guestbook_notes (owner_id, writer_id, body, status, created_at) values (?, ?, 'First words', 'pending', '2026-12-01T09:00:00.000Z')", ROSA, PIA).lastInsertRowid);
    const shown = await cardFor("remove_guestbook_note", { id });
    // The writer deletes her note and writes again the same day: SQLite gives the new one the freed number.
    run("delete from guestbook_notes where id = ?", id);
    const again = Number(run("insert into guestbook_notes (owner_id, writer_id, body, status, created_at) values (?, ?, 'Second words', 'pending', '2026-12-01T11:00:00.000Z')", ROSA, PIA).lastInsertRowid);
    expect(again).toBe(id);
    await expect(confirm(shown)).rejects.toThrow(CARD_CHANGED);
    expect(one("select body from guestbook_notes where id = ?", id)).toEqual({ body: "Second words" });
  });

  it("gets no card for a note that isn't there, or an id that isn't one", async () => {
    await refused("remove_guestbook_note", { id: 999 }, 404);
    await refused("remove_guestbook_note", { id: "1" }, 400);
  });
});

describe("remove_market_item", () => {
  it("names the listing and its owner, and takes it down with the page's confirmation, which only the operation gives", async () => {
    const id = Number(run("insert into market_items (user_id, kind, title, details, price) values (?, 'sell', 'Stoneware bowls', 'Set of four', '$40')", ROSA).lastInsertRowid);
    expect(() => removeMarketItem(ctx(), { id })).toThrow();
    const shown = await cardFor("remove_market_item", { id });
    expect(shown).toMatchObject({
      target: "Market listing by Rosa Member <rosa@x.test>",
      rows: [{ label: "For sale", before: "Stoneware bowls, $40", after: "Removed" }, { label: "Details", before: "Set of four", after: "Removed" }], emails: "", destructive: true,
    });
    expect(await confirm(shown)).toMatchObject({ ok: true });
    expect(one("select 1 from market_items where id = ?", id)).toBeUndefined();
    expect(audited("market.item-removed", shown.id)).toEqual([expect.objectContaining({ member: ROSA, kind: "sell" })]);
  });

  it("keeps the words of a listing her My market tab hides from admins off the card", async () => {
    run("update profiles set market_visibility = 'hidden' where id = ?", ROSA);
    const id = Number(run("insert into market_items (user_id, kind, title, details) values (?, 'give', 'Private title', 'Private details')", ROSA).lastInsertRowid);
    const shown = await cardFor("remove_market_item", { id });
    expect(shown.rows).toEqual([{ label: "To give away", before: "Not shown: her My market tab doesn’t show it to admins.", after: "Removed" }]);
    expect(JSON.stringify(shown)).not.toContain("Private");
    expect(JSON.stringify([shown.target, shown.rows, shown.notes])).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    // An edit she makes after the card changes it, though its words aren't shown: the old Confirm no longer stands.
    run("update market_items set title = 'Edited', updated_at = '2099-01-01T00:00:00.000Z' where id = ?", id);
    await expect(confirm(shown)).rejects.toThrow(CARD_CHANGED);
    expect(one("select title from market_items where id = ?", id)).toEqual({ title: "Edited" });
  });

  it("gets no card for a listing that isn't there", async () => {
    await refused("remove_market_item", { id: 999 }, 404);
  });
});

describe("the weekly question", () => {
  const week = () => addWeeks(mondayOf(), 1);
  const question = () => one<{ question: string; tab: string; choices: string }>("select question, tab, choices from weekly_questions where week = ?", week());

  it("sets a new week's question as the page stores it, with no Undo that could take members' answers", async () => {
    const shown = await cardFor("set_weekly_question", { week: week(), question: "  What   are you reading? " });
    expect(shown).toMatchObject({
      target: `The weekly question for the week of ${week()}`, notifies: true, emails: "",
      rows: [{ label: "Question", after: "What are you reading?" }, { label: "Tab her answer follows", after: "Just for fun" }, { label: "Choices", after: "None: a short written answer" }],
    });
    expect(shown.notes[0]).toMatch(/^The Monday email is off/);
    const done = await confirm(shown);
    expect(done).toMatchObject({ ok: true });
    expect(done).not.toHaveProperty("undo");
    expect(question()).toEqual({ question: "What are you reading?", tab: "fun", choices: "[]" });
    expect(audited("weekly.question.set", shown.id)).toEqual([expect.objectContaining({ changed: false })]);
    await expect(decideProposal(ctx(), shown.id, "undo")).rejects.toMatchObject({ status: 409 });
  });

  it("rewords one nobody has answered, showing it now and after, and Undo puts the old words back exactly", async () => {
    run("insert into weekly_questions (week, question, tab, choices) values (?, 'Tea or coffee?', 'favorites', ?)", week(), JSON.stringify(["Tea", "Coffee"]));
    const shown = await cardFor("set_weekly_question", { week: week(), question: "Morning or night?", tab: "fun", choices: ["Morning", "Night"] });
    expect(shown.rows).toEqual([
      { label: "Question", before: "Tea or coffee?", after: "Morning or night?" },
      { label: "Tab her answer follows", before: "Favorites", after: "Just for fun" },
      { label: "Choices", before: "Tea / Coffee", after: "Morning / Night" },
    ]);
    await confirm(shown);
    const undo = await undoOf(shown);
    expect(undo.rows[0]).toEqual({ label: "Question", before: "Morning or night?", after: "Tea or coffee?" });
    await confirm(undo);
    expect(question()).toEqual({ question: "Tea or coffee?", tab: "favorites", choices: JSON.stringify(["Tea", "Coffee"]) });
  });

  it("says whom the Monday email reaches while it is on", async () => {
    vi.stubEnv("WEEKLY_EMAIL", "on");
    const shown = await cardFor("set_weekly_question", { week: week(), question: "What are you reading?" });
    expect(shown.emails).toMatch(/^Approved members owed the Monday email who haven’t answered/);
  });

  it("gets no card for a question members have answered, a week gone by, or words the page refuses", async () => {
    run("insert into weekly_questions (week, question) values (?, 'Tea or coffee?')", week());
    run("insert into weekly_answers (week, user_id, answer) values (?, ?, 'Tea')", week(), ROSA);
    await refused("set_weekly_question", { week: week(), question: "Changed?" }, 409);
    await refused("set_weekly_question", { week: addWeeks(mondayOf(), -1), question: "Late?" }, 400);
    await refused("set_weekly_question", { week: addWeeks(mondayOf(), 2), question: "One?", choices: ["Only"] }, 400);
  });

  it("removes a question with its answers, saying how many go, and refuses if more came in after the card", async () => {
    run("insert into weekly_questions (week, question) values (?, 'Tea or coffee?')", week());
    run("insert into weekly_answers (week, user_id, answer) values (?, ?, 'Tea')", week(), ROSA);
    run("insert into weekly_answers (week, user_id, answer) values (?, ?, 'Coffee')", week(), PIA);
    const shown = await cardFor("remove_weekly_question", { week: week() });
    expect(shown).toMatchObject({ destructive: true, emails: "", rows: [{ label: "Question", before: "Tea or coffee?", after: "Removed" }, { label: "Answers", before: "2", after: "Removed" }] });
    expect(shown.notes[0]).toBe("2 members’ answers go with it, from the feed and from their profiles.");
    run("insert into weekly_answers (week, user_id, answer) values (?, ?, 'Tea')", week(), ADMIN);
    await expect(confirm(shown)).rejects.toThrow(CARD_CHANGED);
    expect(question()).toBeDefined();
    const again = (await listProposals(ctx())).find((p) => p.id === shown.id)!;
    expect(await confirm(again)).toMatchObject({ ok: true });
    expect(question()).toBeUndefined();
    expect(one("select count(*) as n from weekly_answers")).toEqual({ n: 0 });
    expect(audited("weekly.question.removed", shown.id)).toEqual([expect.objectContaining({ answers: 3 })]);
  });

  it("removes one member's answer, naming her and what she wrote", async () => {
    run("insert into weekly_questions (week, question) values (?, 'Tea or coffee?')", week());
    run("insert into weekly_answers (week, user_id, answer) values (?, ?, 'Tea, always')", week(), ROSA);
    const shown = await cardFor("remove_weekly_answer", { week: week(), slug: "rosa-member-12" });
    expect(shown).toMatchObject({ target: `${ROSA_LABEL}, her answer for the week of ${week()}`, rows: [{ label: "Answer", before: "Tea, always", after: "Removed" }], destructive: true, emails: "" });
    expect(shown.notes[0]).toBe("The question: “Tea or coffee?”");
    expect(await confirm(shown)).toMatchObject({ ok: true });
    expect(one("select 1 from weekly_answers where user_id = ?", ROSA)).toBeUndefined();
    expect(audited("weekly.answer.removed", shown.id)).toEqual([expect.objectContaining({ week: week() })]);
  });

  it("keeps an answer she hides from admins off the card", async () => {
    run("insert into weekly_questions (week, question) values (?, 'Tea or coffee?')", week());
    run("insert into weekly_answers (week, user_id, answer) values (?, ?, 'Private answer')", week(), ROSA);
    run("insert into lexicon_tabs (user_id, tab, visibility) values (?, 'fun', 'hidden')", ROSA);
    const shown = await cardFor("remove_weekly_answer", { week: week(), slug: "rosa-member-12" });
    expect(shown.rows).toEqual([{ label: "Answer", before: "Not shown: she keeps her “Just for fun” answers from admins, or isn’t listed.", after: "Removed" }]);
    expect(JSON.stringify(shown)).not.toContain("Private answer");
    expect(JSON.stringify([shown.target, shown.rows, shown.notes])).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    run("update weekly_answers set answer = 'Changed', answered_at = '2099-01-01T00:00:00.000Z' where user_id = ?", ROSA);
    await expect(confirm(shown)).rejects.toThrow(CARD_CHANGED);
    expect(one("select answer from weekly_answers where user_id = ?", ROSA)).toEqual({ answer: "Changed" });
  });

  it("gets no card for a question or an answer that isn't there", async () => {
    await refused("remove_weekly_question", { week: week() }, 404);
    run("insert into weekly_questions (week, question) values (?, 'Tea or coffee?')", week());
    await refused("remove_weekly_answer", { week: week(), slug: "rosa-member-12" }, 404);
    await refused("remove_weekly_answer", { week: week(), slug: "nobody-99" }, 404);
  });
});
