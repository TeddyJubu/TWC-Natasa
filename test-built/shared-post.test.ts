// A post or an article its writer made public (migration 0096; Natasa's request, 2026-12-23), over HTTP with no PIN and no
// session: the page, its share tags, its photo, and every way round to one she didn't open.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nonceProblems } from "../scripts/smoke-cutover";
import { APP_ORIGIN, startBuiltServer, type BuiltServer } from "./harness";

const NIA = "11111111-1111-4111-8111-111111111111";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let server: BuiltServer;
const get = (path: string, headers: Record<string, string> = {}) => fetch(server.origin + path, { redirect: "manual", headers });
const FN = { "Sec-Fetch-Site": "same-origin", "x-tsr-serverFn": "true", Accept: "application/json" };
/** The value of a head tag, as a link preview reads it. */
const tag = (html: string, property: string) => new RegExp(`<meta (?:property|name)="${property}" content="([^"]*)"`).exec(html)?.[1];

beforeAll(async () => {
  server = await startBuiltServer({ withPin: true });
  const db = new DatabaseSync(join(server.dataDir, "twc.db"));
  db.exec("pragma busy_timeout = 5000");
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Nia Holt', 'nia@example.test', 1, '2026-01-01', '2026-01-01')`).run(NIA);
  db.prepare("update profiles set status = 'approved', directory_visible = 1, full_name = 'Nia Holt', neighborhood = 'Greenpoint' where id = ?").run(NIA);
  for (const audience of ["area", "members", "public"]) {
    const photo = `${NIA}/${audience}-1.png`;
    db.prepare("insert into feed_posts (id, author_id, kind, body, photos, audience) values (?, ?, 'update', ?, ?, ?)").run(audience, NIA, `Words for ${audience}`, JSON.stringify([{ name: photo, alt: "" }]), audience);
    const file = join(server.dataDir, "uploads", "feed", photo);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, PNG);
    db.prepare("insert into articles (id, author_id, slug, title, body, status, published_at, first_published_month, audience) values (?, ?, ?, ?, ?, 'published', '2026-12-01T00:00:00.000Z', '2026-12', ?)")
      .run(`a-${audience}`, NIA, `on-${audience}`, `Title for ${audience}`, `Article for ${audience}`, audience);
  }
  db.close();
});
afterAll(() => server?.stop());

describe("a shared post or article, with no PIN and no account", () => {
  it("opens the public post, with what a link preview shows and the club's logo beside it", async () => {
    const page = await get("/posts/public");
    expect(page.status).toBe(200);
    expect(page.headers.get("cache-control")).toContain("no-store");
    expect(page.headers.get("x-robots-tag")).toContain("noindex");
    const html = await page.text();
    expect(html).toContain("Words for public");
    expect([tag(html, "og:title"), tag(html, "og:description"), tag(html, "og:url"), tag(html, "og:image")])
      .toEqual(["Nia Holt on The Women’s Collective", "Words for public", `${APP_ORIGIN}/posts/public`, `${APP_ORIGIN}/og-image.jpg?v=3`]);
    expect(nonceProblems(html, page.headers.get("content-security-policy"))).toEqual([]);
  });

  it("answers every other post's address, and one that never was, alike: a 404 with no word of it", async () => {
    for (const id of ["area", "members", "never"]) {
      const page = await get(`/posts/${id}`);
      expect(page.status).toBe(404);
      const html = await page.text();
      expect(html).toContain("We couldn’t open that post.");
      expect(html).not.toMatch(/Words for|Nia Holt/);
    }
  });

  it("opens the public article, and gives the others' readers the sign-in note only", async () => {
    const page = await get("/articles/on-public");
    const html = await page.text();
    expect([page.status, tag(html, "og:title"), html.includes("Article for public")]).toEqual([200, "Title for public", true]);
    for (const slug of ["on-area", "on-members"]) {
      const closed = await (await get(`/articles/${slug}`)).text();
      expect(closed).toContain("For members, for now");
      expect(closed).not.toMatch(/Title for|Article for|Nia Holt/);
    }
  });

  it("serves the public post's photo and no other", async () => {
    const [area, members, open] = await Promise.all(["area", "members", "public"].map((a) => get(`/media/feed/${NIA}/${a}-1.png`)));
    expect([area.status, members.status, open.status]).toEqual([404, 404, 200]);
    expect(open.headers.get("cache-control")).toBe("private, no-cache");
  });

  it("answers the two functions behind them, and keeps the newsfeed's shut", async () => {
    const ask = (name: string, data: object) => get(`/_serverFn/open-${name}?payload=${encodeURIComponent(JSON.stringify({ t: { t: 10, i: 0, p: { k: ["data"], v: [{ t: 10, i: 1, p: { k: Object.keys(data), v: Object.values(data).map((s) => ({ t: 1, s })) }, o: 0 }] }, o: 0 }, f: 63, m: [] }))}`, FN);
    const [open, closed] = [await ask("publicPostFn", { id: "public" }), await ask("publicPostFn", { id: "members" })];
    expect([open.status, closed.status]).toEqual([200, 200]);
    expect(await open.text()).toContain("Words for public");
    expect(await closed.text()).not.toContain("Words for");
    expect(await (await ask("articleFn", { slug: "on-members" })).text()).not.toMatch(/Title for|Article for/);
    expect((await get("/_serverFn/open-feedFn", FN)).status).toBe(401);
    expect((await get("/feed?post=public")).status).toBe(401);
  });

  it("sends every link on it through the server, so the PIN is asked for where it is needed", async () => {
    const html = await (await get("/posts/public")).text();
    expect(html).toContain('href="/auth?next=%2Ffeed%3Fpost%3Dpublic"');
    expect((await get("/directory")).status).toBe(401);
  });
});
