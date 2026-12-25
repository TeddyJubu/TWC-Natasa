// The Business extras (SYE-78): the lead form on a Business member's page and her profile stats. Who may send and read,
// what the email carries and never carries, the caps, read/unread and delete, what counts as a view, the weeks and the
// retention, and erasure with either account.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { erasePerson } from "@/server/erase-person";
import {
  LEADS_PER_PAIR_DAY, LEADS_PER_SENDER_DAY, OWNER_MAILS_PER_DAY, STATS_DAYS, countView, deleteLead, leadForm, markLead, nyDay, ownLeads, oldestDay, profileStats, pruneProfileStats, recordView, sendLead, startStatsPrune, stopStatsPrune,
} from "./leads.server";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = 86_400_000;
const NOW = Date.parse("2027-03-10T17:00:00Z");
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const all = (sql: string, ...a: (string | number)[]) => db.prepare(sql).all(...a).map((r) => ({ ...r }));
const slug = (who: string) => `m-${(db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n}`;
function member(n: number, name: string, tier = "member", status = "approved"): string {
  const who = id(n);
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, '', ?, 1, '2026-01-01', '2026-01-01')`).run(who, `${who}@x.test`);
  db.prepare("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = ?, tier = ? where id = ?").run(name, tier, who);
  if (status !== "approved") db.prepare("update profiles set status = ? where id = ?").run(status, who);
  return who;
}
const admin = (n: number) => {
  const who = id(n);
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Ad', ?, 1, '2026-01-01', '2026-01-01')`).run(who, `${who}@x.test`);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(who);
  return who;
};
const leadMail = () => all("select recipient, subject, body, topic from outbox where topic like 'lead:%' order by id") as { recipient: string; subject: string; body: string; topic: string }[];

let next = 100;
beforeEach(() => { db = openDb(":memory:"); });

describe("the lead form", () => {
  it("is on a listed Business (or Nonprofit) member's page, for an approved member with the directory, and nobody else", () => {
    next += 20;
    const [biz, np, plain, reader] = [member(next, "Bea Biz", "business"), member(next + 1, "Nia Np", "nonprofit"), member(next + 2, "Mia Member"), member(next + 3, "Rosa Reader")];
    const guest = member(next + 4, "Gia Guest", "guest");
    const pending = member(next + 5, "Pat Pending", "member", "pending");
    const ad = admin(next + 6);
    expect(leadForm(as(reader), slug(biz))).toEqual({ to: "Bea", from: "Rosa Reader" });
    expect(leadForm(as(reader), slug(np))).toEqual({ to: "Nia", from: "Rosa Reader" });
    expect(leadForm(as(reader), slug(plain))).toBeNull();
    for (const who of [null, guest, pending, ad, biz]) expect(leadForm(as(who), slug(biz))).toBeNull();
    db.prepare("update profiles set directory_visible = 0 where id = ?").run(np);
    expect(leadForm(as(reader), slug(np))).toBeNull();
  });

  it("refuses alike a page without one, so it tells nobody who is there", () => {
    next += 20;
    const [biz, plain, reader] = [member(next, "Bea", "business"), member(next + 1, "Mia"), member(next + 2, "Rosa")];
    db.prepare("update profiles set directory_visible = 0 where id = ?").run(biz);
    const refusal = (s: string) => { try { sendLead(as(reader), { slug: s, message: "Hi" }, NOW); } catch (e) { return [(e as Error).message, (e as { status?: number }).status]; } return null; };
    expect(refusal(slug(biz))).toEqual(["We couldn’t find that member.", 404]);
    expect(refusal(slug(plain))).toEqual(["We couldn’t find that member.", 404]);
    expect(refusal("m-99999")).toEqual(["We couldn’t find that member.", 404]);
    expect(refusal(slug(reader))).toEqual(["We couldn’t find that member.", 404]);
    expect(all("select * from profile_leads")).toEqual([]);
    for (const who of [null, member(next + 3, "Gia", "guest")]) expect(() => sendLead(as(who), { slug: slug(biz), message: "Hi" }, NOW)).toThrow();
  });

  it("stores the lead under her profile's name, never a typed one, and emails the owner with neither address", () => {
    next += 20;
    const [biz, reader] = [member(next, "Bea Biz", "business"), member(next + 1, "Rosa Reader")];
    expect(() => sendLead(as(reader), { slug: slug(biz), message: "Hi", name: "Someone Else" }, NOW)).toThrow(/Invalid/);
    expect(sendLead(as(reader), { slug: slug(biz), message: "  Could you cater\r\nour launch?  " }, NOW)).toEqual({ sent: true });
    const [lead] = all("select owner_id, sender_id, sender_name, message, read_at from profile_leads");
    expect(lead).toEqual({ owner_id: biz, sender_id: reader, sender_name: "Rosa Reader", message: "Could you cater\nour launch?", read_at: null });
    const [mail, ...more] = leadMail();
    expect(more).toEqual([]);
    expect(mail.recipient).toBe(`${biz}@x.test`);
    expect(mail.subject).toBe("A message from Rosa Reader through your profile");
    expect(mail.body).toContain("Could you cater\nour launch?");
    expect(mail.body).toMatch(/\/members\/rosa-reader-\d+\n/);
    expect(mail.body).toContain("/account#leads");
    expect(mail.body).not.toContain("@");
    expect(mail.topic).toMatch(/^lead:\d+$/);
    for (const message of ["", "   ", "a\n".repeat(12), "flip\u202Eit", "x".repeat(1001), 42]) {
      expect(() => sendLead(as(member(next + 2 + message.toString().length % 7, "X")), { slug: slug(biz), message }, NOW)).toThrow();
    }
  });

  it("is one message, one email and one of her day's two when it is sent again after a lost answer", () => {
    next += 20;
    const [biz, reader] = [member(next, "Bea Biz", "business"), member(next + 1, "Rosa Reader")];
    const again = (message: string) => sendLead(as(reader), { slug: slug(biz), message, attempt: "a".repeat(32) }, NOW);
    expect([again("Hi"), again("Hi")]).toEqual([{ sent: true }, { sent: true }]);
    expect([all("select message from profile_leads"), leadMail()].map((r) => r.length)).toEqual([1, 1]);
    again("Hi, and one more thing");
    expect(all("select message from profile_leads")).toHaveLength(2);
  });

  it("caps a pair and a sender a day, and stops emailing an owner past her day's cap while still storing", () => {
    next += 40;
    const [biz, reader] = [member(next, "Bea", "business"), member(next + 1, "Rosa")];
    for (let i = 0; i < LEADS_PER_PAIR_DAY; i++) sendLead(as(reader), { slug: slug(biz), message: `Hi ${i}` }, NOW);
    expect(() => sendLead(as(reader), { slug: slug(biz), message: "Again" }, NOW)).toThrow(/today/);
    sendLead(as(reader), { slug: slug(biz), message: "Next day" }, NOW + DAY + 1);
    const busy = member(next + 2, "Busy");
    for (let i = 0; i < LEADS_PER_SENDER_DAY; i++) db.prepare("insert into profile_leads (owner_id, sender_id, sender_name, message, created_at) values (?, ?, 'Busy', 'x', ?)").run(reader, busy, NOW);
    expect(() => sendLead(as(busy), { slug: slug(biz), message: "One more" }, NOW)).toThrow(/a day/);
    const popular = member(next + 3, "Pop", "business");
    const senders = Array.from({ length: OWNER_MAILS_PER_DAY + 2 }, (_, i) => member(next + 4 + i, `S${i}`));
    for (const s of senders) sendLead(as(s), { slug: slug(popular), message: "Hello" }, NOW);
    expect(all("select count(*) as n from profile_leads where owner_id = ?", popular)).toEqual([{ n: OWNER_MAILS_PER_DAY + 2 }]);
    expect(all("select count(*) as n from outbox where recipient = ?", `${popular}@x.test`)).toEqual([{ n: OWNER_MAILS_PER_DAY }]);
    // Past the cap her bell still rings for each (TWCN-19).
    expect(all("select count(*) as n from notifications where user_id = ? and kind = 'message.lead'", popular)).toEqual([{ n: OWNER_MAILS_PER_DAY + 2 }]);
    // Leads kept for her daily or weekly summary (TWCN-19) count toward the same day's limit; past it, no email and no
    // further summary item, but her bell still rings.
    const summarized = member(next + 30, "Sum", "business");
    for (let i = 0; i < OWNER_MAILS_PER_DAY; i++) db.prepare("insert into notification_digest (user_id, grp, kind, mode, subject, body, topic, created_at) values (?, 'messages', 'message.lead', 'daily', 's', 'b', ?, ?)").run(summarized, `lead:x${i}`, NOW);
    sendLead(as(senders[0]!), { slug: slug(summarized), message: "Hello" }, NOW);
    expect(all("select count(*) as n from outbox where recipient = ?", `${summarized}@x.test`)).toEqual([{ n: 0 }]);
    expect(all("select count(*) as n from notification_digest where user_id = ?", summarized)).toEqual([{ n: OWNER_MAILS_PER_DAY }]);
    expect(all("select count(*) as n from notifications where user_id = ? and kind = 'message.lead'", summarized)).toEqual([{ n: 1 }]);
  });

  it("is hers to read, mark and delete; another member's id is not found, and deleting takes back its unsent mail", () => {
    next += 20;
    const [biz, reader, other] = [member(next, "Bea", "business"), member(next + 1, "Rosa Reader"), member(next + 2, "Olga")];
    sendLead(as(reader), { slug: slug(biz), message: "Hello Bea" }, NOW);
    const own = ownLeads(as(biz));
    expect(own).toMatchObject({ open: true, leads: [{ from: { name: "Rosa Reader", slug: expect.stringMatching(/^rosa-reader-\d+$/) }, message: "Hello Bea", at: NOW, read: false }] });
    const leadId = own.leads[0].id;
    expect(ownLeads(as(reader))).toEqual({ open: false, leads: [] });
    for (const who of [other, reader]) {
      expect(() => markLead(as(who), { id: leadId, read: true })).toThrow(/couldn’t find/);
      expect(() => deleteLead(as(who), { id: leadId })).toThrow(/couldn’t find/);
    }
    expect(() => markLead(as(null), { id: leadId, read: true })).toThrow();
    expect(markLead(as(biz), { id: leadId, read: true }).leads[0].read).toBe(true);
    expect(markLead(as(biz), { id: leadId, read: false }).leads[0].read).toBe(false);
    expect(leadMail()).toHaveLength(1);
    db.prepare("update outbox set status = 'sent' where topic = ?").run(`lead:${leadId}`);
    expect(deleteLead(as(biz), { id: leadId })).toEqual({ open: true, leads: [] });
    expect(leadMail()).toEqual([]);
    sendLead(as(member(next + 3, "Nell")), { slug: slug(biz), message: "Next" }, NOW);
    expect(ownLeads(as(biz)).leads[0].id).toBeGreaterThan(leadId);
  });

  it("goes with either account, its unsent mail included", () => {
    next += 20;
    const [biz, a, b] = [member(next, "Bea", "business"), member(next + 1, "Ada"), member(next + 2, "Bo")];
    sendLead(as(a), { slug: slug(biz), message: "From Ada" }, NOW);
    sendLead(as(b), { slug: slug(biz), message: "From Bo" }, NOW);
    erasePerson(db, { userId: a, email: `${a}@x.test` });
    expect(all("select sender_name from profile_leads")).toEqual([{ sender_name: "Bo" }]);
    expect(leadMail().map((m) => m.body.includes("From Bo"))).toEqual([true]);
    erasePerson(db, { userId: biz, email: `${biz}@x.test` });
    expect(all("select * from profile_leads")).toEqual([]);
    expect(leadMail()).toEqual([]);
  });
});

describe("profile stats", () => {
  it("count a member's view of a Business page once a day, a free member's of her constellation too, never her own, an admin's or a pending reader's", () => {
    next += 20;
    const [biz, reader, plain] = [member(next, "Bea", "business"), member(next + 1, "Rosa"), member(next + 2, "Mia")];
    const [guest, pending, ad] = [member(next + 3, "Gia", "guest"), member(next + 4, "Pat", "member", "pending"), admin(next + 5)];
    const at = NOW + 3 * DAY;
    for (const who of [reader, reader, guest, pending, ad, biz, null]) countView(db, as(who).actor, { id: biz, tier: "business" }, at);
    countView(db, as(reader).actor, { id: plain, tier: "member" }, at);
    expect(all("select owner_id, day, views, leads from profile_stats_daily")).toEqual([{ owner_id: biz, day: nyDay(at), views: 2, leads: 0 }]);
    countView(db, as(reader).actor, { id: biz, tier: "business" }, at + DAY);
    expect(all("select views from profile_stats_daily where owner_id = ? order by day", biz)).toEqual([{ views: 2 }, { views: 1 }]);
  });

  it("are recorded when her page is shown, never by the profile read, and never for an admin with a member profile", () => {
    next += 20;
    const [biz, reader, adminMember] = [member(next, "Bea", "business"), member(next + 1, "Rosa"), member(next + 2, "Ada")];
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(adminMember);
    const at = NOW + 20 * DAY;
    for (const who of [biz, adminMember]) recordView(as(who), { slug: slug(biz) }, at);
    expect(recordView(as(reader), { slug: "m-99999" }, at)).toEqual({ ok: true });
    expect(all("select * from profile_stats_daily")).toEqual([]);
    expect(recordView(as(reader), { slug: slug(biz) }, at)).toEqual({ ok: true });
    expect(all("select views from profile_stats_daily where owner_id = ?", biz)).toEqual([{ views: 1 }]);
    expect(() => recordView(as(null), { slug: slug(biz) }, at)).toThrow();
    expect(() => recordView(as(reader), { slug: slug(biz), who: reader }, at)).toThrow(/Invalid/);
  });

  it("show her own last 12 weeks, newest first, with leads; nothing on a tier without them; and keep STATS_DAYS", () => {
    next += 20;
    const [biz, reader, plain] = [member(next, "Bea", "business"), member(next + 1, "Rosa"), member(next + 2, "Mia")];
    const add = (day: string, views: number, leads: number) => db.prepare("insert into profile_stats_daily (owner_id, day, views, leads) values (?, ?, ?, ?)").run(biz, day, views, leads);
    add("2027-03-08", 4, 1);
    add("2027-03-10", 2, 0);
    add("2027-03-07", 5, 0);
    add("2027-02-28", 7, 2);
    add("2026-01-01", 9, 9);
    const stats = profileStats(as(biz), NOW);
    expect(stats.open && stats.weeks.length).toBe(12);
    expect(stats.open && stats.weeks.slice(0, 2)).toEqual([{ week: "2027-03-08", views: 6, leads: 1 }, { week: "2027-03-01", views: 5, leads: 0 }]);
    // This month so far, for "My profile": from the 1st in New York, so never the week that began in February.
    expect(stats.open && stats.month).toEqual({ views: 11, leads: 1 });
    expect(profileStats(as(plain), NOW)).toEqual({ open: false });
    expect(() => profileStats(as(null), NOW)).toThrow();
    sendLead(as(reader), { slug: slug(biz), message: "Hi" }, NOW);
    expect(all("select views, leads from profile_stats_daily where owner_id = ? and day = ?", biz, nyDay(NOW))).toEqual([{ views: 2, leads: 1 }]);
    expect(all("select day from profile_stats_daily where day < ?", nyDay(NOW - STATS_DAYS * DAY))).toEqual([]);
  });

  it("are pruned past STATS_DAYS daily, even for a page nobody visits again", () => {
    next += 20;
    const [quiet, busy] = [member(next, "Quinn", "business"), member(next + 1, "Bea", "business")];
    const add = (who: string, day: string) => db.prepare("insert into profile_stats_daily (owner_id, day, views, leads) values (?, ?, 1, 0)").run(who, day);
    const edge = nyDay(NOW - STATS_DAYS * DAY);
    const before = nyDay(NOW - (STATS_DAYS + 1) * DAY);
    for (const who of [quiet, busy]) { add(who, before); add(who, edge); add(who, nyDay(NOW)); }
    expect(pruneProfileStats(db, NOW)).toBe(2);
    expect(all("select owner_id, day from profile_stats_daily order by owner_id, day")).toEqual([
      { owner_id: quiet, day: edge }, { owner_id: quiet, day: nyDay(NOW) }, { owner_id: busy, day: edge }, { owner_id: busy, day: nyDay(NOW) },
    ].sort((a, b) => a.owner_id.localeCompare(b.owner_id) || a.day.localeCompare(b.day)));
    expect(pruneProfileStats(db, NOW)).toBe(0);
    // Counted on the calendar: late on a standard-time evening, the cutoff isn't pushed a day later by the clock change.
    const late = Date.parse("2028-11-06T04:30:00Z");
    expect(nyDay(late)).toBe("2028-11-05");
    expect(oldestDay(late)).toBe("2027-10-02");
    add(quiet, "2027-10-01");
    add(quiet, "2027-10-02");
    expect(pruneProfileStats(db, late)).toBe(5);
    expect(all("select day from profile_stats_daily where owner_id = ?", quiet)).toEqual([{ day: "2027-10-02" }]);
    try {
      startStatsPrune(db);
      startStatsPrune(db);
    } finally {
      stopStatsPrune();
    }
  });
});
