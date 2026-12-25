// Articles' rules (SYE-61, migration 0049, articles.server.ts): who writes, publishes and reads, the monthly allowance by
// tier and its lift, the feed post, the "everyone" switch, an admin's removal, and the formatting subset's safety.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { mediaFile, writeMedia } from "@/server/media";
import { TINY } from "@/test/images";
import { deletePost, feed, love } from "@/features/feed/feed.server";
import { serveMedia } from "@/server/media";
import {
  allowance, articleRequest, liftArticleLimit, memberArticles, monthOf, myArticles, publishArticle, readArticle, removeArticle, saveArticle, unpublishArticle,
} from "./articles.server";
import { blocks, excerptOf, inline } from "./format";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, BEA, CARA, PIA, BIZ] = ["a1", "b1", "c1", "d1", "e1"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).run(...a);
const addUser = (who: string, name: string) => {
  const now = new Date().toISOString();
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now, now);
};
const write = (who: string, title = "On bread", body = "Flour, water, **time**.") => saveArticle(as(who), { title, body });
const slugOf = (who: string) => {
  const r = db.prepare("select full_name, catalogue_number from profiles where id = ?").get(who) as { full_name: string; catalogue_number: number };
  return `${r.full_name.toLowerCase()}-${r.catalogue_number}`;
};

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-articles-")));
  db = openDb(":memory:");
  for (const [who, name] of [[ADMIN, "Ada"], [BEA, "Bea"], [CARA, "Cara"], [PIA, "Pia"], [BIZ, "Bo"]]) addUser(who, name);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Bea' where id = ?", BEA);
  run("update profiles set status = 'approved', neighborhood = 'Sunnyside', full_name = 'Cara' where id = ?", CARA);
  run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Bo', tier = 'business' where id = ?", BIZ);
});
beforeEach(() => { run("delete from articles"); run("delete from article_lifts"); run("delete from feed_posts"); vi.stubEnv("LEXICON_EVERYONE", ""); });
afterAll(() => vi.unstubAllEnvs());

describe("writing", () => {
  it("only approved members and admins write; a new article is a draft only she reads", () => {
    expect(() => write(PIA)).toThrow(/members only/i);
    expect(() => saveArticle(as(null), { title: "x", body: "y" })).toThrow(/sign in/i);
    for (const [title, body] of [["\u200b", "y"], ["x", "\u200b\u2060"]]) expect(() => saveArticle(as(BEA), { title, body })).toThrow(/Please (add a title|write your article)/);
    const a = write(BEA);
    expect(a.status).toBe("draft");
    expect(readArticle(as(BEA), a.slug)).toMatchObject({ article: { title: "On bread", mine: true } });
    // A form's CRLF line breaks are stored as typed.
    expect(saveArticle(as(BEA), { id: a.id, title: "t", body: "a\r\n\r\nb" }).body).toBe("a\n\nb");
    for (const who of [CARA, ADMIN, PIA, null]) expect(readArticle(as(who), a.slug)).toBeNull();
  });

  it("checks the title and words, and keeps the address when the title changes", () => {
    expect(() => saveArticle(as(BEA), { title: " ", body: "x" })).toThrow(/title/);
    expect(() => saveArticle(as(BEA), { title: "x".repeat(161), body: "x" })).toThrow(/160/);
    expect(() => saveArticle(as(BEA), { title: "x", body: "" })).toThrow(/write/);
    const a = write(BEA);
    const b = saveArticle(as(BEA), { id: a.id, title: "On rye", body: "Darker." });
    expect([b.slug, b.title, b.body]).toEqual([a.slug, "On rye", "Darker."]);
  });

  it("nobody edits, publishes or unpublishes another's article", () => {
    const a = write(BEA);
    for (const who of [CARA, ADMIN]) {
      expect(() => saveArticle(as(who), { id: a.id, title: "Mine now", body: "x" })).toThrow(/isn’t there/);
      expect(() => publishArticle(as(who), { id: a.id })).toThrow(/isn’t there/);
      expect(() => unpublishArticle(as(who), { id: a.id })).toThrow(/isn’t there/);
    }
  });

  it("a cover goes through the upload checks and is replaced and removed with the article", () => {
    expect(() => saveArticle(as(BEA), { title: "t", body: "b", cover: new TextEncoder().encode("GIF89a") })).toThrow(/JPG, PNG or WebP/);
    const a = saveArticle(as(BEA), { title: "t", body: "b", cover: TINY.png });
    const first = (db.prepare("select cover from articles where id = ?").get(a.id) as { cover: string }).cover;
    expect(existsSync(mediaFile("feed", first)!)).toBe(true);
    saveArticle(as(BEA), { id: a.id, title: "t", body: "b", cover: TINY.png });
    expect(existsSync(mediaFile("feed", first)!)).toBe(false);
    saveArticle(as(BEA), { id: a.id, title: "t", body: "b", removeCover: true });
    expect((db.prepare("select cover from articles where id = ?").get(a.id) as { cover: string | null }).cover).toBeNull();
  });
});

describe("publishing", () => {
  it("a member publishes one a month, counted once even if she takes it down and puts it up again", () => {
    const a = write(BEA);
    publishArticle(as(BEA), { id: a.id });
    expect(allowance(db, as(BEA).actor!)).toEqual({ month: monthOf(), used: 1, limit: 1 });
    unpublishArticle(as(BEA), { id: a.id });
    publishArticle(as(BEA), { id: a.id });
    expect(allowance(db, as(BEA).actor!).used).toBe(1);
    const b = write(BEA, "Second");
    expect(() => publishArticle(as(BEA), { id: b.id })).toThrow(expect.objectContaining({ code: "ARTICLE_LIMIT", status: 409 }));
  });

  it("an earlier month's article doesn't count", () => {
    const a = write(BEA);
    publishArticle(as(BEA), { id: a.id });
    run("update articles set first_published_month = '2020-01' where id = ?", a.id);
    publishArticle(as(BEA), { id: write(BEA, "Fresh").id });
  });

  it("business publishes two; a guest none; an admin lifts the limit for the month, logged", () => {
    for (const t of ["1", "2"]) publishArticle(as(BIZ), { id: write(BIZ, t).id });
    expect(() => publishArticle(as(BIZ), { id: write(BIZ, "3").id })).toThrow(/2 of your 2/);
    run("update profiles set tier = 'guest' where id = ?", CARA);
    // Nonprofit carries Business's allowance (plans.ts benefitsOf).
    run("update profiles set tier = 'nonprofit' where id = ?", BIZ);
    expect(allowance(db, as(BIZ).actor!).limit).toBe(2);
    run("update profiles set tier = 'business' where id = ?", BIZ);
    expect(() => publishArticle(as(CARA), { id: write(CARA).id })).toThrow(expect.objectContaining({ code: "TIER_LOCKED", status: 403 }));
    expect(() => liftArticleLimit(as(BEA), { memberId: CARA })).toThrow(/admins only/i);
    expect(liftArticleLimit(as(ADMIN), { memberId: CARA })).toMatchObject({ limit: null });
    publishArticle(as(CARA), { id: myArticles(as(CARA)).articles[0].id });
    liftArticleLimit(as(ADMIN), { memberId: CARA });
    expect((db.prepare("select count(*) as n from audit_log where kind = 'article.limit-lifted' and subject_id = ?").get(CARA) as { n: number }).n).toBe(1);
    run("update profiles set tier = 'member' where id = ?", CARA);
  });

  it("the first publishing posts it to the feed once, shown only while it is published", () => {
    const a = write(BEA, "On bread", "First line.\n\nSecond.");
    publishArticle(as(BEA), { id: a.id });
    const post = () => feed(as(CARA), {}).posts.find((p) => p.article);
    expect(post()?.article).toEqual({ slug: a.slug, title: "On bread", excerpt: "First line. Second." });
    unpublishArticle(as(BEA), { id: a.id });
    expect(post()).toBeUndefined();
    publishArticle(as(BEA), { id: a.id });
    expect(feed(as(CARA), {}).posts.filter((p) => p.article)).toHaveLength(1);
  });
});

describe("its feed post and cover while it is down", () => {
  it("counts nothing, takes no love, can't be deleted on its own, and its cover is the author's and admins' alone", () => {
    const a = saveArticle(as(BEA), { title: "t", body: "b", cover: TINY.png });
    publishArticle(as(BEA), { id: a.id });
    const post = feed(as(CARA), {}).posts.find((p) => p.article)!;
    expect(post.canDelete).toBe(false);
    expect(() => deletePost(as(BEA), { id: post.id })).toThrow(expect.objectContaining({ status: 409 }));
    expect(feed(as(BEA), {}).mine.posts).toBe(1);
    const cover = (db.prepare("select cover from articles where id = ?").get(a.id) as { cover: string }).cover;
    const media = (who: string) => serveMedia(db, as(who).actor, `/media/feed/${cover}`).status;
    expect(media(CARA)).toBe(200);
    expect(serveMedia(db, as(CARA).actor, `/media/feed/${cover}`).headers.get("Cache-Control")).toBe("private, no-store");
    // A cover file no article names any more is no one's.
    writeMedia("feed", `${BEA}/article-gone-1.png`, TINY.png);
    expect(serveMedia(db, as(CARA).actor, `/media/feed/${BEA}/article-gone-1.png`).status).toBe(404);
    unpublishArticle(as(BEA), { id: a.id });
    expect(feed(as(BEA), {}).mine.posts).toBe(0);
    expect(feed(as(CARA), {}).week).toBe(0);
    expect(() => love(as(CARA), { postId: post.id, on: true })).toThrow(/removed/);
    expect([media(CARA), media(BEA), media(ADMIN)]).toEqual([404, 200, 200]);
  });
});

describe("reading", () => {
  it("members and admins read a published article; a visitor or pending account gets the sign-in note, never the words", () => {
    const a = write(BEA, "On bread", "The secret is time.");
    publishArticle(as(BEA), { id: a.id });
    for (const who of [CARA, ADMIN]) expect(readArticle(as(who), a.slug)).toMatchObject({ article: { body: "The secret is time.", indexable: false } });
    for (const who of [null, PIA]) {
      expect(readArticle(as(who), a.slug)).toEqual({ signIn: true });
      expect(JSON.stringify(readArticle(as(who), a.slug))).not.toContain("secret");
    }
  });

  it("with the everyone switch on, a visitor reads a listed member's article, indexable, without its cover", () => {
    vi.stubEnv("LEXICON_EVERYONE", "on");
    const a = saveArticle(as(BEA), { title: "On bread", body: "Words.", cover: TINY.png });
    publishArticle(as(BEA), { id: a.id });
    const read = readArticle(as(null), a.slug);
    expect(read).toMatchObject({ article: { body: "Words.", indexable: true, author: { name: "Bea" } } });
    expect(read && "article" in read && read.article.cover).toBeFalsy();
    // Member pages are members' only: no link to hers.
    expect(read && "article" in read && read.article.author.slug).toBeFalsy();
    // Cara isn't listed: her article stays for members.
    const c = write(CARA);
    publishArticle(as(CARA), { id: c.id });
    expect(readArticle(as(null), c.slug)).toEqual({ signIn: true });
  });

  it("an author no longer in takes her articles with her, from herself too", () => {
    const a = write(BEA);
    publishArticle(as(BEA), { id: a.id });
    run("update profiles set status = 'declined' where id = ?", BEA);
    expect(readArticle(as(CARA), a.slug)).toBeNull();
    expect(readArticle(as(BEA), a.slug)).toBeNull();
    expect(feed(as(CARA), {}).posts.filter((p) => p.article)).toEqual([]);
    run("update profiles set status = 'approved' where id = ?", BEA);
  });

  it("her profile's tab lists her published articles to members and admins, newest first", () => {
    const a = write(BEA, "First");
    const b = write(BEA, "Draft only");
    publishArticle(as(BEA), { id: a.id });
    expect(memberArticles(as(CARA), { slug: slugOf(BEA) }).map((x) => x.title)).toEqual(["First"]);
    expect(memberArticles(as(ADMIN), { slug: slugOf(BEA) }).map((x) => x.title)).toEqual(["First"]);
    for (const who of [null, PIA]) expect(memberArticles(as(who), { slug: slugOf(BEA) })).toEqual([]);
    expect(memberArticles(as(CARA), { slug: "nobody-999" })).toEqual([]);
    expect(b.status).toBe("draft");
  });

  it("her profile's tab follows the visibility she set for Articles and socials", () => {
    publishArticle(as(BEA), { id: write(BEA, "Shown to whom she chose").id });
    run("insert into lexicon_tabs (user_id, tab, visibility) values (?, 'articles', 'hidden')", BEA);
    expect(memberArticles(as(CARA), { slug: slugOf(BEA) })).toEqual([]);
    expect(memberArticles(as(ADMIN), { slug: slugOf(BEA) })).toEqual([]);
    expect(memberArticles(as(BEA), { slug: slugOf(BEA) }).map((x) => x.title)).toContain("Shown to whom she chose");
    run("delete from lexicon_tabs where user_id = ? and tab = 'articles'", BEA);
    expect(memberArticles(as(CARA), { slug: slugOf(BEA) }).map((x) => x.title)).toContain("Shown to whom she chose");
    // With the Lexicon public, a visitor reads the list while the tab is Everyone (its default), and not once it is narrower.
    vi.stubEnv("LEXICON_EVERYONE", "on");
    expect(memberArticles(as(null), { slug: slugOf(BEA) }).map((x) => x.title)).toContain("Shown to whom she chose");
    run("insert into lexicon_tabs (user_id, tab, visibility) values (?, 'articles', 'members')", BEA);
    expect(memberArticles(as(null), { slug: slugOf(BEA) })).toEqual([]);
    expect(memberArticles(as(CARA), { slug: slugOf(BEA) }).map((x) => x.title)).toContain("Shown to whom she chose");
    run("delete from lexicon_tabs where user_id = ? and tab = 'articles'", BEA);
  });
});

describe("removing", () => {
  it("an admin removes one for good with its feed post and cover, logged; nobody else can", () => {
    const a = saveArticle(as(BEA), { title: "t", body: "b", cover: TINY.png });
    publishArticle(as(BEA), { id: a.id });
    const cover = (db.prepare("select cover from articles where id = ?").get(a.id) as { cover: string }).cover;
    for (const who of [BEA, CARA, null]) expect(() => removeArticle(as(who), { id: a.id })).toThrow();
    removeArticle(as(ADMIN), { id: a.id });
    expect(readArticle(as(BEA), a.slug)).toBeNull();
    expect(db.prepare("select count(*) as n from feed_posts where article_id = ?").get(a.id)).toEqual({ n: 0 });
    expect(existsSync(mediaFile("feed", cover)!)).toBe(false);
    expect((db.prepare("select count(*) as n from audit_log where kind = 'article.removed' and subject_id = ?").get(a.id) as { n: number }).n).toBe(1);
  });
});

describe("POST /api/articles", () => {
  const post = (who: string | null, form: FormData, length?: number) => articleRequest(as(who), new Request("http://app.test/api/articles", {
    method: "POST", body: form, headers: length === undefined ? {} : { "content-length": String(length) },
  }));
  it("refuses a body too large before reading it, and anyone not a member", async () => {
    const form = new FormData();
    form.set("title", "t"); form.set("body", "b");
    expect((await post(BEA, form, 50 * 1024 * 1024)).status).toBe(413);
    expect((await post(PIA, form, 100)).status).toBe(403);
    const ok = await post(BEA, form, 100);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ title: "t", status: "draft" });
  });
});

describe("a save over other words, or sent again", () => {
  const send = (key: string, fields: Record<string, string>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    return articleRequest(as(CARA), new Request("http://app.test/api/articles", { method: "POST", body: form, headers: { "content-length": "100", "idempotency-key": key } }));
  };
  const mine = () => myArticles(as(CARA)).articles.map((a) => [a.title, a.body]);

  it("makes one draft of a save whose answer was lost, with her newer words if she changed them", async () => {
    const key = "1".repeat(32);
    const [first, again] = [await (await send(key, { title: "Bread", body: "Flour." })).json(), await (await send(key, { title: "Bread", body: "Flour." })).json()];
    expect(again.id).toBe(first.id);
    expect(mine()).toEqual([["Bread", "Flour."]]);
    expect((await (await send(key, { title: "Bread", body: "Flour and salt." })).json()).id).toBe(first.id);
    expect(mine()).toEqual([["Bread", "Flour and salt."]]);
  });

  it("refuses words written over an older version, and takes them over the one that stands, whatever its status", async () => {
    const a = write(CARA, "Bread", "Flour.");
    const was = myArticles(as(CARA)).articles[0]!.revision!;
    publishArticle(as(CARA), { id: a.id });
    expect(myArticles(as(CARA)).articles[0]!.revision).toBe(was);
    saveArticle(as(CARA), { id: a.id, was, title: "Bread", body: "Newer words." });
    const refused = await send("2".repeat(32), { id: a.id, was, title: "Breads", body: "Flour." });
    expect([refused.status, (await refused.json()).code]).toEqual([409, "ARTICLE_CHANGED"]);
    expect(mine()).toEqual([["Bread", "Newer words."]]);
    expect((await send("2".repeat(32), { id: a.id, was: myArticles(as(CARA)).articles[0]!.revision!, title: "Breads", body: "Newer words." })).status).toBe(200);
  });
});

describe("the formatting subset", () => {
  it("draws paragraphs, subheadings, lists, bold, italic and https links, and nothing as HTML", () => {
    // A subheading or a list needs no blank line around it.
    expect(blocks("Before\n## Why\nOne\ntwo\n- a\n- b\nafter").map((b) => b.kind)).toEqual(["p", "h", "p", "ul", "p"]);
    expect(blocks("## Why\n\nOne *two* **three**\nfour\n\n- a\n- b")).toEqual([
      { kind: "h", text: [{ text: "Why" }] },
      { kind: "p", lines: [[{ text: "One " }, { text: "two", italic: true }, { text: " " }, { text: "three", bold: true }], [{ text: "four" }]] },
      { kind: "ul", items: [[{ text: "a" }], [{ text: "b" }]] },
    ]);
    expect(inline("see https://example.com/x. <b>")).toEqual([{ text: "see " }, { text: "https://example.com/x", href: "https://example.com/x" }, { text: ". <b>" }]);
    expect(inline("javascript:alert(1) http://plain.test")).toEqual([{ text: "javascript:alert(1) http://plain.test" }]);
    expect(inline("https://en.wikipedia.org/wiki/Bread_(food), then (https://x.test/a).")).toEqual([
      { text: "https://en.wikipedia.org/wiki/Bread_(food)", href: "https://en.wikipedia.org/wiki/Bread_(food)" },
      { text: ", then (" }, { text: "https://x.test/a", href: "https://x.test/a" }, { text: ")." },
    ]);
    expect(excerptOf("ab😀cd", 3)).toBe("ab…");
    expect(excerptOf("## Head\n\n" + "word ".repeat(100), 30)).toBe("word word word word word…");
  });
});
