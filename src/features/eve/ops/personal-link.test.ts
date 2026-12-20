// Eve's email_personal_link: the server makes the link and mails it to her, and its URL is only ever in that mail.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { setEmailChoice } from "@/server/notify";
import { LINK_EMAIL_OFF, mintReviewLink, openReview, revokeReviewLink } from "@/features/member-links/member-links.server";
import { LINK_PLACEHOLDER } from "@/features/member-links/link-email";
import { openSpotlight } from "@/features/member-links/spotlight.server";
import { decideProposal, listProposals, propose, resetWriteLimits } from "../eve.server";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/email", async (original) => ({ ...(await original<typeof import("@/server/email")>()), sendEmail: send }));

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const BEA = "00000000-0000-4000-8000-00000000000b";
let db: DB;
let logged: string[];
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const all = (sql: string, ...args: string[]) => db.prepare(sql).all(...args) as Record<string, unknown>[];
const links = () => all("select purpose, used_at, expires_at from member_links order by rowid");
const mails = () => all("select recipient, subject, body, topic, status from outbox order by id") as { recipient: string; subject: string; body: string; topic: string }[];
const cardFor = async (input: unknown) => {
  const answer = await propose(ctx(), "email_personal_link", input);
  return { answer, card: (await listProposals(ctx())).at(-1)! };
};
const row = (card: { rows: { label: string; after?: string | null }[] }, label: string) => card.rows.find((r) => r.label === label)?.after;
const tokenIn = (body: string) => /\?t=([A-Za-z0-9_-]{43})\b/.exec(body)![1]!;

beforeEach(() => {
  send.mockReset().mockResolvedValue({ sent: true });
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-of-at-least-32-characters");
  logged = [];
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args.map(String).join(" ")));
  resetWriteLimits();
  db = openDb(":memory:");
  for (const [id, email] of [[ADMIN, "admin@x.test"], [BEA, "bea@x.test"]] as const) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, '2026-01-01', '2026-01-01')`).run(id, email);
  }
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  db.prepare("update profiles set full_name = 'Bea Lopez', status = 'approved' where id = ?").run(BEA);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("email_personal_link", () => {
  it.each([
    ["review", "Member review form", "Your member review for The Women’s Collective", openReview],
    ["spotlight", "Weekly Spotlight form", "Your Weekly Spotlight for The Women’s Collective", openSpotlight],
  ] as const)("shows the %s email, then mails a working link whose URL is nowhere else", async (purpose, form, subject, open) => {
    const { answer, card } = await cardFor({ member_id: BEA, purpose });
    // Proposing rehearses it and leaves nothing behind.
    expect([links(), mails()]).toEqual([[], []]);
    expect(card).toMatchObject({ notifies: true });
    expect([row(card, "New link"), row(card, "Email to"), row(card, "Email subject")]).toEqual([form, "bea@x.test", subject]);
    expect(row(card, "Email text")).toContain(LINK_PLACEHOLDER);

    const result = await decideProposal(ctx(), card.id, "confirm", card.seen);
    expect(result).toMatchObject({ ok: true });
    const [mail, ...more] = mails();
    expect(more).toEqual([]);
    expect(mail).toMatchObject({ recipient: "bea@x.test", subject, topic: `personal-link:${purpose}:${BEA}` });
    const token = tokenIn(mail!.body);
    const url = `https://club.test/${purpose}?t=${token}`;
    // What she gets is what the card showed, with the link in its place and her unsubscribe after it.
    expect(mail!.body.startsWith(row(card, "Email text")!.trimEnd().replace(LINK_PLACEHOLDER, url))).toBe(true);
    expect(mail!.body).toContain("https://club.test/unsubscribe");
    expect(open({ db, actor: null }, { token })).not.toBeNull();

    // Every other table, what Eve and the admin are told, and the log.
    const tables = (all("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> 'outbox'") as { name: string }[])
      .map(({ name }) => [name, all(`select * from "${name}"`)]);
    for (const told of [answer, card, result, await listProposals(ctx()), tables, logged]) expect(JSON.stringify(told)).not.toContain(token);
    const audit = all("select actor_id, subject_id, detail from audit_log where kind = 'member.link_emailed'");
    expect(audit).toEqual([{ actor_id: ADMIN, subject_id: BEA, detail: expect.any(String) }]);
    expect(JSON.parse(String(audit[0]!.detail))).toEqual({ purpose, via: "eve", proposal: card.id });
  });

  it("says an unused link stops working, and that reviews are closed", async () => {
    mintReviewLink(ctx(), { member_id: BEA });
    db.prepare("insert into forms_state (kind, open, message, updated_at) values ('review', 0, '', '2026-01-01') on conflict (kind) do update set open = 0").run();
    const { card } = await cardFor({ member_id: BEA });
    expect(card.notes).toEqual(expect.arrayContaining([expect.stringContaining("unused link of this kind stops working"), expect.stringContaining("Member reviews are closed")]));
  });

  it("is refused, with no link made, for someone not approved and for a member who turned Community emails off", async () => {
    setEmailChoice(db, BEA, "community", "off");
    await expect(cardFor({ member_id: BEA })).rejects.toThrow(LINK_EMAIL_OFF);
    setEmailChoice(db, BEA, "community", null);
    const { card } = await cardFor({ member_id: BEA });
    // Off since the card was made: Confirm reads it again.
    setEmailChoice(db, BEA, "community", "off");
    await decideProposal(ctx(), card.id, "confirm", card.seen).catch(() => undefined);
    expect([links(), mails()]).toEqual([[], []]);
    db.prepare("update profiles set status = 'pending' where id = ?").run(BEA);
    await expect(cardFor({ member_id: BEA })).rejects.toThrow(/approved members/);
  });

  it("takes back a mail still waiting when its link is replaced or revoked, and only that kind's", async () => {
    for (const purpose of ["review", "spotlight"]) {
      const { card } = await cardFor({ member_id: BEA, purpose });
      await decideProposal(ctx(), card.id, "confirm", card.seen);
    }
    expect(mails()).toHaveLength(2);
    expect(revokeReviewLink(ctx(), { member_id: BEA, purpose: "review" })).toBe(1);
    expect(mails().map((m) => m.topic)).toEqual([`personal-link:spotlight:${BEA}`]);
    mintReviewLink(ctx(), { member_id: BEA, purpose: "spotlight" });
    expect(mails()).toEqual([]);
  });
});
