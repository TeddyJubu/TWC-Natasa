// The Lexicon's AI parts on a real database (SYE-94, docs/superpowers/specs/2026-12-07-lexicon-ai-design.md): off means
// nothing calls a model; on, who may ask, what reaches the model, the daily allowance, the cache and erasure. The model
// is MockLanguageModelV4 from ai/test; nothing reaches a provider.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { erasePerson } from "@/server/erase-person";
import { LIMITS } from "@/features/membership/plans";
import { lexiconProfile, ownLexicon, saveLexicon } from "@/features/lexicon/lexicon.server";
import { LIMITS as FIELD, type LexiconPatch } from "@/features/lexicon/prompts";
import { BIO_MAX } from "./help";
import { draftFor, helperState, helpRequest, MAX_HELP_REQUEST, youBothSummary } from "./lexicon-ai.server";

const ai = vi.hoisted(() => ({ on: false, prompts: [] as string[], reply: "" as string | Error }));
vi.mock("@/server/ai", async (original) => {
  const real = await original<typeof import("@/server/ai")>();
  const { MockLanguageModelV4 } = await import("ai/test");
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      ai.prompts.push(JSON.stringify(prompt));
      if (ai.reply instanceof Error) throw ai.reply;
      return { content: [{ type: "text", text: ai.reply }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
    },
  });
  return { ...real, aiHelperOn: () => ai.on, aiModel: async () => (ai.on ? model : null) };
});

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ANA, BEA, GIA, PEN] = ["a1", "b1", "c1", "d1", "e1"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
const user = (who: string, name: string) =>
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
function member(who: string, name: string, hood: string, listed = true) {
  user(who, name);
  run("update profiles set status = 'approved', directory_visible = ?, full_name = ?, neighborhood = ?, role_title = 'Founder' where id = ?", listed ? 1 : 0, name, hood, who);
}
const num = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
const slug = (who: string) => `x-${num(who)}`;
const save = (who: string, patch: LexiconPatch) => saveLexicon(as(who), patch);
const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const summaries = () => count("select count(*) as n from you_both_summaries");
const post = (body: unknown, headers: Record<string, string> = {}) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("https://twc.example/api/lexicon/help", {
    method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), ...headers },
  });
};
const answer = async (r: Response) => ({ status: r.status, body: (await r.json().catch(() => null)) as Record<string, unknown> | null });
const SECRET = "Pilates every Tuesday at the Y";

beforeAll(() => vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-lexicon-ai-"))));
beforeEach(() => {
  ai.on = true;
  ai.prompts = [];
  ai.reply = "You both grew up in Serbia and love Café Grumpy.";
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = openDb(":memory:");
  member(ADMIN, "Admin Person", "Astoria", false);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  member(ANA, "Ana Petrović", "Astoria");
  member(BEA, "Bea Marković", "Sunnyside");
  member(GIA, "Gia Guest", "Astoria");
  run("update profiles set tier = 'guest' where id = ?", GIA);
  user(PEN, "Pen Pending");
  save(ANA, { answers: {
    grew_up: { kind: "place", place: "Belgrade", country: "Serbia" }, spot: { kind: "name", name: "Café Grumpy" },
    recharge: { kind: "name", name: SECRET }, what_i_do: { kind: "line", text: "Ceramics" },
  } });
  save(BEA, { answers: {
    grew_up: { kind: "place", place: "Novi Sad", country: "Serbia" }, spot: { kind: "name", name: "cafe grumpy" },
    recharge: { kind: "name", name: SECRET },
  }, visibility: { fun: "hidden" } });
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("switched off", () => {
  it("off: no button, no summary, the route 404s, the model is never called", async () => {
    ai.on = false;
    expect(await helperState(as(ANA))).toBeNull();
    expect((await helpRequest(as(ANA), post({ prompt: "what_i_do", notes: "pots" }))).status).toBe(404);
    const page = lexiconProfile(as(ANA), slug(BEA))!;
    expect(page.youBoth!.length).toBeGreaterThanOrEqual(2);
    expect(page).not.toHaveProperty("youBothSummary");
    expect(page).not.toHaveProperty("youBothAsk");
    expect(await youBothSummary(as(ANA), slug(BEA))).toBeNull();
    expect(ai.prompts).toEqual([]);
    expect(count("select count(*) as n from audit_log where kind like 'ai.%'")).toBe(0);
  });
});

describe("Help me write it", () => {
  it("is offered to members and admins only, with what is left today", async () => {
    expect(await helperState(as(ANA))).toEqual({ left: LIMITS.aiDraftsPerDay.member });
    run("update profiles set tier = 'business' where id = ?", BEA);
    expect(await helperState(as(BEA))).toEqual({ left: LIMITS.aiDraftsPerDay.business });
    expect(await helperState(as(ADMIN))).toEqual({ left: null });
    expect(await helperState(as(GIA))).toBeNull();
    expect(await helperState(as(PEN))).toBeNull();
    await expect(helperState(as(null))).rejects.toThrow(/sign in/i);
  });

  it("refuses a body over the limit or of unknown size, unread", async () => {
    const big = post({ prompt: "what_i_do", notes: "x" }, { "content-length": String(MAX_HELP_REQUEST + 1) });
    expect((await helpRequest(as(ANA), big)).status).toBe(413);
    const unknown = new Request("https://twc.example/api/lexicon/help", { method: "POST", body: "{}" });
    expect((await helpRequest(as(ANA), unknown)).status).toBe(411);
    expect(big.bodyUsed || unknown.bodyUsed).toBe(false);
    expect(ai.prompts).toEqual([]);
  });

  it("refuses the signed out, a pending account and the guest tier before reading the body", async () => {
    for (const [who, status] of [[null, 401], [PEN, 403], [GIA, 403]] as const) {
      const request = post({ prompt: "what_i_do", notes: "pots" });
      expect((await helpRequest(as(who), request)).status).toBe(status);
      expect(request.bodyUsed).toBe(false);
    }
    expect(ai.prompts).toEqual([]);
  });

  it("refuses another field, no notes, notes over 500 characters and a body that isn't JSON", async () => {
    for (const body of [{ prompt: "spot", notes: "x" }, { prompt: "full_name", notes: "x" }, { prompt: "what_i_do", notes: "  " }, { prompt: "what_i_do", notes: "x".repeat(501) }, { prompt: "what_i_do" }, "not json"]) {
      expect((await helpRequest(as(ANA), post(body))).status).toBe(400);
    }
    expect(ai.prompts).toEqual([]);
  });

  it("a draft is plain text cut to the field's limit and is not saved", async () => {
    const before = ownLexicon(as(ANA));
    ai.reply = `**I throw** <em>stoneware</em> pots ${"in Astoria ".repeat(30)}`;
    const { status, body } = await answer(await helpRequest(as(ANA), post({ prompt: "what_i_do", notes: "pots, stoneware, astoria" })));
    expect(status).toBe(200);
    const draft = body!.draft as string;
    expect(draft).toMatch(/^I throw stoneware pots in Astoria/);
    expect([...draft].length).toBeLessThanOrEqual(FIELD.line);
    expect(draft).not.toMatch(/[<>*\n]/);
    expect(body!.left).toBe(LIMITS.aiDraftsPerDay.member - 1);
    expect(ownLexicon(as(ANA))).toEqual(before);
    ai.reply = "I make bread. ".repeat(60);
    const bio = await draftFor(as(ANA), { prompt: "bio", notes: "sourdough, astoria, neighbours" });
    expect([...bio.draft].length).toBeLessThanOrEqual(BIO_MAX);
    expect(ai.prompts.at(-1)).toContain("what brought you to the collective");
    ai.reply = "First. ".repeat(200);
    const story = await draftFor(as(ANA), { prompt: "business_story", notes: "started in my kitchen" });
    expect([...story.draft].length).toBeLessThanOrEqual(FIELD.story);
  });

  it("sends only her notes and the field's question: no name, no email, no other answer", async () => {
    await draftFor(as(ANA), { prompt: "business_story", notes: "kitchen table, 2019, first kiln" });
    const [sent] = ai.prompts;
    expect(sent).toContain("kitchen table, 2019, first kiln");
    expect(sent).toContain("How your business started");
    for (const leak of ["Ana", "Petrović", "@x.test", "Ceramics", "Belgrade", SECRET, ANA]) expect(sent).not.toContain(leak);
  });

  it("counts every call against the daily allowance, failures too; an admin has none", async () => {
    ai.reply = new Error("overloaded");
    const per = LIMITS.aiDraftsPerDay.member;
    for (let i = 0; i < per; i++) expect((await helpRequest(as(ANA), post({ prompt: "what_i_do", notes: "pots" }))).status).toBe(503);
    const spent = await answer(await helpRequest(as(ANA), post({ prompt: "what_i_do", notes: "pots" })));
    expect(spent).toMatchObject({ status: 429, body: { error: expect.stringMatching(/today’s drafts/) } });
    expect(ai.prompts).toHaveLength(per);
    expect(await helperState(as(ANA))).toEqual({ left: 0 });
    const rows = db.prepare("select actor_id, detail from audit_log where kind = 'ai.draft'").all() as { actor_id: string; detail: string }[];
    expect(rows).toHaveLength(per);
    expect(rows.every((r) => r.actor_id === ANA && r.detail === JSON.stringify({ prompt: "what_i_do" }))).toBe(true);
    // A day later the allowance is back.
    db.exec("drop trigger audit_log_no_update");
    run("update audit_log set at = '2000-01-01T00:00:00.000Z'");
    expect(await helperState(as(ANA))).toEqual({ left: per });
    ai.reply = "Pots.";
    for (let i = 0; i < per + 2; i++) await draftFor(as(ADMIN), { prompt: "what_i_do", notes: "pots" });
  });

  it("stops a burst with the rate limit", async () => {
    ai.reply = "Pots.";
    run("update profiles set tier = 'business' where id = ?", BEA);
    db.exec("drop trigger audit_log_no_update");
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await helpRequest(as(BEA), post({ prompt: "what_i_do", notes: "pots" }))).status);
      run("update audit_log set at = '2000-01-01T00:00:00.000Z'");
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe("the You both summary", () => {
  it("sends only the shared, visible facts: no hidden tab, no name, no email", async () => {
    const page = lexiconProfile(as(ANA), slug(BEA))!;
    expect(page.youBothAsk).toBe(true);
    expect(page.youBoth!.map((f) => f.prompt)).toEqual(["grew_up", "spot"]);
    expect(await youBothSummary(as(ANA), slug(BEA))).toEqual({ summary: "You both grew up in Serbia and love Café Grumpy." });
    const [sent] = ai.prompts;
    expect(sent).toContain("grew up in Serbia");
    expect(sent).toMatch(/love caf[eé] grumpy/i);
    for (const leak of [SECRET, "Ana", "Bea", "Petrović", "Marković", "@x.test", "Novi Sad", "Belgrade", "Ceramics", ANA, BEA]) expect(sent).not.toContain(leak);
  });

  it("a cached summary lasts while the facts do, and is rewritten when they change", async () => {
    await youBothSummary(as(ANA), slug(BEA));
    expect(lexiconProfile(as(ANA), slug(BEA))).toMatchObject({ youBothSummary: "You both grew up in Serbia and love Café Grumpy." });
    expect(lexiconProfile(as(ANA), slug(BEA))).not.toHaveProperty("youBothAsk");
    expect(await youBothSummary(as(ANA), slug(BEA))).toEqual({ summary: "You both grew up in Serbia and love Café Grumpy." });
    save(BEA, { answers: { what_i_do: { kind: "line", text: "Florist" } } });
    expect(lexiconProfile(as(ANA), slug(BEA))).toHaveProperty("youBothSummary");
    expect(ai.prompts).toHaveLength(1);
    save(BEA, { answers: { school: { kind: "name", name: "Hunter College" } } });
    save(ANA, { answers: { school: { kind: "name", name: "Hunter College" } } });
    const page = lexiconProfile(as(ANA), slug(BEA))!;
    expect(page).not.toHaveProperty("youBothSummary");
    expect(page.youBothAsk).toBe(true);
    ai.reply = "You both grew up in Serbia, studied at Hunter College and love Café Grumpy.";
    expect(await youBothSummary(as(ANA), slug(BEA))).toEqual({ summary: ai.reply });
    expect(ai.prompts).toHaveLength(2);
    expect(summaries()).toBe(1);
  });

  it("keeps the facts' line on a failure, a timeout or an answer that isn't a You both sentence", async () => {
    for (const reply of [new Error("down"), "", "Here is a sentence about Ana.", `You both ${"x".repeat(300)}`]) {
      ai.reply = reply;
      const got = await youBothSummary(as(ANA), slug(BEA));
      if (got) expect([...got.summary].length).toBeLessThanOrEqual(200);
      else expect(got).toBeNull();
    }
    ai.reply = "Here is a sentence about Ana.";
    db.exec("delete from you_both_summaries");
    expect(await youBothSummary(as(ANA), slug(BEA))).toBeNull();
    expect(lexiconProfile(as(ANA), slug(BEA))).not.toHaveProperty("youBothSummary");
  });

  it("asks nothing with fewer than two facts, on her own page, for a guest or once the allowance is spent", async () => {
    save(BEA, { answers: { spot: null } });
    expect(lexiconProfile(as(ANA), slug(BEA))).not.toHaveProperty("youBothAsk");
    expect(await youBothSummary(as(ANA), slug(BEA))).toBeNull();
    expect(await youBothSummary(as(ANA), slug(ANA))).toBeNull();
    expect(await youBothSummary(as(GIA), slug(BEA))).toBeNull();
    await expect(youBothSummary(as(PEN), slug(BEA))).rejects.toThrow(/Members only/);
    await expect(youBothSummary(as(null), slug(BEA))).rejects.toThrow(/sign in/i);
    expect(ai.prompts).toEqual([]);
    save(BEA, { answers: { spot: { kind: "name", name: "Café Grumpy" } } });
    for (let i = 0; i < LIMITS.aiSummariesPerDay.member; i++) db.prepare("insert into audit_log (actor_id, kind) values (?, 'ai.you_both')").run(ANA);
    expect(lexiconProfile(as(ANA), slug(BEA))).not.toHaveProperty("youBothAsk");
    expect(await youBothSummary(as(ANA), slug(BEA))).toBeNull();
    expect(ai.prompts).toEqual([]);
  });

  it("erasure removes her summaries, as reader and as owner", async () => {
    await youBothSummary(as(ANA), slug(BEA));
    await youBothSummary(as(BEA), slug(ANA));
    expect(summaries()).toBe(2);
    erasePerson(db, { userId: ANA, email: `${ANA}@x.test` });
    expect(summaries()).toBe(0);
  });
});
