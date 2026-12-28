// Her Lexicon "Looking for" answer as a feed post (Lexicon §5.7, SYE-84), through saveLexicon and the feed: set, changed
// and cleared; only for a listed member on a tier with feed posts; shown only to readers her Looking for tab lets in.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { saveLexicon } from "@/features/lexicon/lexicon.server";
import { saveProfile } from "@/features/members/members.server";
import { deletePost, feed, feedPost, love, reply } from "./feed.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANA, BEA, CORA, GIA, DORA] = ["b1", "b2", "b3", "b4", "b5"].map(id);
let db: DB;
const as = (who: string): Ctx => ({ db, actor: { id: who, email: `${who}@x.test` } });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
function member(who: string, name: string, hood: string, listed = true) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
  run("update profiles set status = 'approved', directory_visible = ?, full_name = ?, neighborhood = ? where id = ?", listed ? 1 : 0, name, hood, who);
}
const looking = (who: string, text: string | null) =>
  saveLexicon(as(who), { answers: { looking_for: text === null ? null : { kind: "line", text } } });
const posts = () => db.prepare("select author_id, kind, body, looking_for from feed_posts order by created_at").all().map((r) => ({ ...r }));
const seen = (reader: string) => feed(as(reader), {}).posts.filter((p) => p.lookingFor).map((p) => p.body);

beforeAll(() => vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-looking-"))));
beforeEach(() => {
  db = openDb(":memory:");
  member(ANA, "Ana", "Astoria");          // Western Queens
  member(BEA, "Bea", "Astoria");          // Western Queens, her neighbourhood
  member(CORA, "Cora", "Greenpoint");     // North Brooklyn
  member(GIA, "Gia", "Astoria");
  run("update profiles set tier = 'guest' where id = ?", GIA);
  member(DORA, "Dora", "Astoria", false);
});
afterAll(() => vi.unstubAllEnvs());

describe("her Looking for post", () => {
  it("appears when she sets it, as one ask marked Looking for", () => {
    looking(ANA, "A photographer for my launch");
    expect(posts()).toEqual([{ author_id: ANA, kind: "ask", body: "A photographer for my launch", looking_for: 1 }]);
    const [p] = feed(as(BEA), {}).posts;
    expect(p).toMatchObject({ kind: "ask", body: "A photographer for my launch", lookingFor: true, canDelete: false });
    expect(feed(as(BEA), { filter: "hood" }).posts.map((x) => x.body)).toEqual(["A photographer for my launch"]);
  });
  it("is replaced by a new post when she changes it, left alone when she resaves the same words, gone when she clears it", () => {
    looking(ANA, "A photographer");
    const first = db.prepare("select id from feed_posts").get() as { id: string };
    looking(ANA, "A photographer");
    expect(db.prepare("select id from feed_posts").get()).toEqual(first);
    looking(ANA, "A venue");
    expect(posts()).toEqual([{ author_id: ANA, kind: "ask", body: "A venue", looking_for: 1 }]);
    expect(db.prepare("select id from feed_posts").get()).not.toEqual(first);
    looking(ANA, null);
    expect(posts()).toEqual([]);
  });
  it("is never shown for the guest tier or an unlisted member, and hides when she unlists or becomes a guest", () => {
    looking(GIA, "A coworking spot");
    looking(DORA, "A mentor");
    expect([seen(BEA), seen(CORA)]).toEqual([[], []]);
    looking(ANA, "A photographer");
    run("update profiles set directory_visible = 0 where id = ?", ANA);
    expect(seen(BEA)).toEqual([]);
    run("update profiles set directory_visible = 1, tier = 'guest' where id = ?", ANA);
    expect(seen(BEA)).toEqual([]);
    run("update profiles set tier = 'member' where id = ?", ANA);
    expect(seen(BEA)).toEqual(["A photographer"]);
  });
  it("reaches only readers her Looking for tab lets in", () => {
    looking(ANA, "A photographer");
    // Her post goes to her constellation, as every post does, so Everyone and Members reach no further than that here.
    expect([seen(BEA), seen(CORA), seen(ANA)]).toEqual([["A photographer"], [], ["A photographer"]]);
    saveLexicon(as(ANA), { visibility: { looking: "constellation" } });
    expect([seen(BEA), seen(CORA), seen(ANA)]).toEqual([["A photographer"], [], ["A photographer"]]);
    saveLexicon(as(ANA), { visibility: { looking: "hidden" } });
    expect([seen(BEA), seen(ANA)]).toEqual([[], ["A photographer"]]);
  });
  it("is shown to a Guest reader of her own constellation, whose profile tabs she reads, and to no other Guest", () => {
    looking(ANA, "A photographer");
    expect(seen(GIA)).toEqual(["A photographer"]);
    saveLexicon(as(ANA), { visibility: { looking: "hidden" } });
    expect(seen(GIA)).toEqual([]);
    saveLexicon(as(ANA), { visibility: { looking: "everyone" } });
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", GIA);
    expect(seen(GIA)).toEqual([]);
  });
  it("takes no love or reply from a reader her tab leaves out, nor opens for her by its link", () => {
    looking(ANA, "A photographer");
    const { id: post } = db.prepare("select id from feed_posts").get() as { id: string };
    saveLexicon(as(ANA), { visibility: { looking: "constellation" } });
    expect(() => love(as(CORA), { postId: post, on: true })).toThrow(/removed/);
    expect(() => reply(as(CORA), { postId: post, body: "Me!" })).toThrow(/removed/);
    expect(() => feedPost(as(CORA), { id: post })).toThrow(/removed/);
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", GIA);
    expect(() => feedPost(as(GIA), { id: post })).toThrow(/removed/);
    expect(feedPost(as(BEA), { id: post })).toMatchObject({ body: "A photographer", lookingFor: true });
    expect(love(as(BEA), { postId: post, on: true }).loves).toBe(1);
  });
  it("leaves no empty page: posts she can't see are passed over to reach older ones", () => {
    run("insert into feed_posts (id, author_id, kind, body, created_at) values ('old', ?, 'update', 'An older post', '2020-01-01T00:00:00.000Z')", CORA);
    const hidden = Array.from({ length: 45 }, (_, i) => id(`c${i + 10}`));
    hidden.forEach((who, i) => {
      member(who, `H${i}`, "Greenpoint");
      saveLexicon(as(who), { answers: { looking_for: { kind: "line", text: `Thing ${i}` } }, visibility: { looking: "hidden" } });
    });
    member(id("b9"), "Near", "Greenpoint");
    const page = feed(as(id("b9")), {});
    expect(page.posts.map((p) => p.body)).toEqual(["An older post"]);
    expect(page.next).toBeNull();
  });
  it("follows the answer saved from her profile card too; her listing only hides it, replies and all", () => {
    saveProfile(as(ANA), { looking_for: "A studio" });
    expect(posts()).toEqual([{ author_id: ANA, kind: "ask", body: "A studio", looking_for: 1 }]);
    const { id: post } = db.prepare("select id from feed_posts").get() as { id: string };
    reply(as(BEA), { postId: post, body: "I have one" });
    saveProfile(as(ANA), { directory_visible: false });
    expect(seen(BEA)).toEqual([]);
    saveProfile(as(ANA), { directory_visible: true });
    expect(feed(as(BEA), {}).posts.map((p) => [p.id, p.replies.map((r) => r.body)])).toEqual([[post, ["I have one"]]]);
    saveProfile(as(ANA), { looking_for: "" });
    expect(posts()).toEqual([]);
  });
  it("stays deleted when she unlists and lists again with the same answer", () => {
    looking(ANA, "A photographer");
    const { id: post } = db.prepare("select id from feed_posts").get() as { id: string };
    deletePost(as(ANA), { id: post });
    saveProfile(as(ANA), { directory_visible: false });
    saveProfile(as(ANA), { directory_visible: true });
    expect(posts()).toEqual([]);
  });
  it("can be deleted by her; it comes back only when she changes her answer", () => {
    looking(ANA, "A photographer");
    const { id: post } = db.prepare("select id from feed_posts").get() as { id: string };
    deletePost(as(ANA), { id: post });
    saveLexicon(as(ANA), { answers: { looking_for: { kind: "line", text: "A photographer" } } });
    expect(posts()).toEqual([]);
    looking(ANA, "A venue");
    expect(posts()).toHaveLength(1);
  });
});
