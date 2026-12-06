// The Beehiiv consent gate (FIX-IN-REBUILD CRM-182, OPS-450/520/521): nothing is sent without an explicit tick, nothing is
// sent twice, the imported list (consent null) is never replayed, and the application path needs BOTH of its answers.
// An opt-in is an outbox row (migration 0040, task M-7a): queued with the change, sent by the worker (`deliver`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { queueSubscription, sendUnsubscribe, type Optin } from "./beehiiv";
import { erasePerson } from "./erase-person";
import { MAX_ATTEMPTS, RETRY_AFTER_MS, runOutbox } from "./outbox";
import { missedOptIns, newsletterConsent, optInApplicant, submitApplication } from "@/features/applications/applications.server";
import { sampleApplication } from "@/features/applications/fixtures";

const utm = { source: "nbwc.site", medium: "membership", campaign: "membership-optin" };
const optin = (extra: Partial<Optin> = {}): Optin => ({ email: "Rosa@X.test ", name: "Rosa Diaz", consent: true, utm, ...extra });
let db: DB;
let fetchMock: ReturnType<typeof vi.fn>;
const rows = () => db.prepare("select email, source, consent from newsletter_subscribers order by email").all();
const NOW = Date.now() + 60_000;
/** One pass of the outbox worker at `at`. */
const deliver = (at = NOW) => runOutbox(db, { now: () => at, production: true });
const queue = () => db.prepare("select kind, recipient, body, status, attempts, last_error from outbox order by id").all().map((r) => ({ ...r }));

beforeEach(() => {
  db = openDb(":memory:");
  vi.stubEnv("BEEHIIV_API_KEY", "test-key-not-a-secret");
  vi.stubEnv("BEEHIIV_PUBLICATION_ID", "pub_test-1");
  fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("queueSubscription", () => {
  it("queues once with explicit consent and records it; the worker sends: normalised address, no reactivation, double opt-in", async () => {
    expect(queueSubscription(db, optin())).toEqual({ queued: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows()).toEqual([{ email: "rosa@x.test", source: "website", consent: 1 }]);
    expect(queue()).toEqual([{ kind: "newsletter", recipient: "rosa@x.test", body: JSON.stringify({ utm, quiet: false }), status: "queued", attempts: 0, last_error: null }]);
    await deliver();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.beehiiv.com/v2/publications/pub_test-1/subscriptions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key-not-a-secret");
    expect(JSON.parse(init.body as string)).toEqual({
      email: "rosa@x.test", reactivate_existing: false, send_welcome_email: true, double_opt_override: "on",
      utm_source: "nbwc.site", utm_medium: "membership", utm_campaign: "membership-optin",
    });
    expect(queue()).toMatchObject([{ status: "sent", attempts: 1 }]);
  });

  it("the claim and its row commit together: a row that can't be stored leaves no claim", () => {
    db.exec("create trigger no_newsletter before insert on outbox when new.kind = 'newsletter' begin select raise(abort, 'refused'); end");
    expect(() => queueSubscription(db, optin())).toThrow(/refused/);
    expect(rows()).toEqual([]);
  });

  it("deleting her account before the opt-in is sent gives the address back, so she can opt in again", async () => {
    const { beforeAccountDelete } = await import("./account-delete");
    queueSubscription(db, optin());
    beforeAccountDelete(db, { id: "u-1", email: "Rosa@X.test" });
    // Only the deletion at Beehiiv (M-8b) is left: she may be on the list from before.
    expect([rows(), queue()]).toEqual([[], [{ kind: "unsubscribe", recipient: "rosa@x.test", body: "{}", status: "erase_queued", attempts: 0, last_error: null }]]);
    expect(queueSubscription(db, optin())).toEqual({ queued: true });
  });

  it("an opt-in already on its way to Beehiiv keeps its claim when her account is deleted", async () => {
    const { beforeAccountDelete } = await import("./account-delete");
    let answer!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => { answer = r; }));
    queueSubscription(db, optin());
    const sending = deliver();
    await vi.waitFor(() => expect(answer).toBeDefined());
    beforeAccountDelete(db, { id: "u-1", email: "rosa@x.test" });
    answer(new Response("{}", { status: 201 }));
    await sending;
    // The claim waits for the deletion at Beehiiv (M-8b), queued with the erasure; it goes once that is done.
    expect([rows(), queue()]).toEqual([[{ email: "rosa@x.test", source: "website", consent: 1 }],
      [{ kind: "unsubscribe", recipient: "rosa@x.test", body: "{}", status: "erase_queued", attempts: 0, last_error: null }]]);
    fetchMock.mockResolvedValueOnce(Response.json({ data: { id: "sub_1" } })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await deliver();
    expect([rows(), queue()]).toEqual([[], []]);
  });

  it("an opt-in made again after her deletion was queued keeps its new claim when the deletion is done", async () => {
    const { beforeAccountDelete } = await import("./account-delete");
    db.prepare("insert into newsletter_subscribers (email, source, consent) values ('rosa@x.test', 'website', 1)").run();
    beforeAccountDelete(db, { id: "u-1", email: "rosa@x.test" });
    db.prepare("delete from newsletter_subscribers").run();
    expect(queueSubscription(db, optin())).toEqual({ queued: true });
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 404 })).mockResolvedValueOnce(new Response("{}", { status: 201 }));
    await deliver();
    // The deletion went first (queued first), then the new opt-in: she is on the list again, and so is her claim.
    expect(fetchMock.mock.calls.map(([, init]) => (init as RequestInit | undefined)?.method ?? "GET")).toEqual(["GET", "POST"]);
    expect(rows()).toEqual([{ email: "rosa@x.test", source: "website", consent: 1 }]);
  });

  it("never stores the key in the outbox", () => {
    queueSubscription(db, optin());
    expect(JSON.stringify(queue())).not.toContain("test-key-not-a-secret");
  });

  it.each([undefined, null, false, 0, 1, "yes", "true", "on"])("never queues on consent %j", async (consent) => {
    expect(queueSubscription(db, optin({ consent }))).toEqual({ queued: false, reason: "no-consent" });
    await deliver();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
    expect(queue()).toEqual([]);
  });

  it("never queues an address that is already on the list — imported Beehiiv rows (consent null) and explicit no's included", () => {
    db.prepare("insert into newsletter_subscribers (legacy_id, email, source, consent) values ('newsletter-1', 'old@x.test', 'beehiiv', null)").run();
    db.prepare("insert into newsletter_subscribers (email, source, consent) values ('no@x.test', 'website', 0)").run();
    db.prepare("insert into newsletter_subscribers (email, source, consent) values ('yes@x.test', 'website', 1)").run();
    for (const email of ["old@x.test", "OLD@x.test", "no@x.test", "yes@x.test"]) {
      expect(queueSubscription(db, optin({ email }))).toEqual({ queued: false, reason: "already-known" });
    }
    expect(queue()).toEqual([]);
    expect(rows()).toEqual([
      { email: "no@x.test", source: "website", consent: 0 },
      { email: "old@x.test", source: "beehiiv", consent: null },
      { email: "yes@x.test", source: "website", consent: 1 },
    ]);
  });

  it("replaying the same opt-in queues nothing the second time", async () => {
    queueSubscription(db, optin());
    expect(queueSubscription(db, optin())).toEqual({ queued: false, reason: "already-known" });
    await deliver();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is not configured without a valid key and publication id: nothing queued, nothing recorded", () => {
    for (const [key, publication] of [[undefined, "pub"], ["test-key-not-a-secret", undefined], ["short", "pub"], ["test-key-not-a-secret", "bad id!"]]) {
      vi.stubEnv("BEEHIIV_API_KEY", key ?? "");
      vi.stubEnv("BEEHIIV_PUBLICATION_ID", publication ?? "");
      expect(queueSubscription(db, optin())).toEqual({ queued: false, reason: "not-configured" });
    }
    expect(rows()).toEqual([]);
    expect(queue()).toEqual([]);
  });

  it("rejects a bad address before anything is stored", () => {
    for (const email of ["", "nobody", "a@b", "a@@b.co", `${"a".repeat(250)}@x.test`]) {
      expect(queueSubscription(db, optin({ email }))).toEqual({ queued: false, reason: "invalid-email" });
    }
    expect(queue()).toEqual([]);
  });

  it("a Beehiiv refusal or a network error is retried with a fixed code; failing for good releases the claim, so a later opt-in can retry", async () => {
    fetchMock.mockResolvedValue(new Response("secret upstream text", { status: 500 }));
    queueSubscription(db, optin());
    let at = NOW;
    await deliver(at);
    expect(queue()).toMatchObject([{ status: "queued", attempts: 1, last_error: "send-failed" }]);
    expect(rows()).toHaveLength(1);
    fetchMock.mockRejectedValueOnce(new Error("boom"));
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      at += RETRY_AFTER_MS[attempt - 1]!;
      await deliver(at);
    }
    expect(queue()).toMatchObject([{ status: "failed", attempts: MAX_ATTEMPTS, last_error: "send-failed" }]);
    expect(JSON.stringify(queue())).not.toContain("secret upstream text");
    expect(rows()).toEqual([]);
    fetchMock.mockResolvedValue(new Response("{}", { status: 201 }));
    expect(queueSubscription(db, optin())).toEqual({ queued: true });
    await deliver(at);
    expect(rows()).toHaveLength(1);
  });

  it("an imported address is never released by a failure", async () => {
    db.prepare("insert into newsletter_subscribers (legacy_id, email, source, consent) values ('newsletter-2', 'rosa@x.test', 'beehiiv', null)").run();
    db.prepare("insert into outbox (kind, recipient, subject, body, status, attempts, next_at, created_at, updated_at) values ('newsletter', 'rosa@x.test', 'newsletter', ?, 'queued', ?, ?, ?, ?)")
      .run(JSON.stringify({ utm, quiet: false }), MAX_ATTEMPTS - 1, NOW, NOW, NOW);
    fetchMock.mockResolvedValue(new Response("", { status: 500 }));
    await deliver();
    expect(queue()).toMatchObject([{ status: "failed" }]);
    expect(rows()).toEqual([{ email: "rosa@x.test", source: "beehiiv", consent: null }]);
  });
});

describe("newsletterConsent (applications)", () => {
  it("needs the newsletter yes AND the email consent", () => {
    expect(newsletterConsent({ newsletter: { subscribe: true, emailConsent: true } })).toBe(true);
    expect(newsletterConsent({ newsletter: { subscribe: true } })).toBe(false);
    expect(newsletterConsent({ newsletter: { subscribe: true, emailConsent: false } })).toBe(false);
    expect(newsletterConsent({ newsletter: { subscribe: false, emailConsent: true } })).toBe(false);
    expect(newsletterConsent({ newsletter: { subscribe: "true", emailConsent: "true" } })).toBe(false);
    expect(newsletterConsent({})).toBe(false);
  });

  it("reads the imported legacy shape with the same two-answer rule", () => {
    expect(newsletterConsent({ newsletter: "yes", email_subscription_consent: "yes" })).toBe(true);
    expect(newsletterConsent({ newsletter: "yes" })).toBe(false); // the legacy bug: newsletter alone subscribed
    expect(newsletterConsent({ newsletter: "yes", email_subscription_consent: "no" })).toBe(false);
    expect(newsletterConsent({ newsletter: "no", email_subscription_consent: "yes" })).toBe(false);
  });
});

describe("applying", () => {
  const apply = (answers: Record<string, unknown>, email = "new@x.test") =>
    optInApplicant(db, submitApplication({ db, actor: null }, sampleApplication(email, { fullName: "New", answers }))!);

  it("subscribes the applicant who opted in, and only that applicant", async () => {
    apply({ newsletter: { subscribe: true, emailConsent: true } });
    apply({ newsletter: { subscribe: false } }, "no@x.test");
    // Asked for the newsletter without ticking its consent: the form's check refuses it, so nothing is stored or sent.
    expect(() => apply({ newsletter: { subscribe: true } }, "half@x.test")).toThrow(/unsubscribe/);
    apply({}, "silent@x.test");
    await deliver();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string).email).toBe("new@x.test");
    expect(db.prepare("select count(*) as n from applications").get()).toEqual({ n: 3 });
  });

  it("keeps the application when Beehiiv throws", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    expect(apply({ newsletter: { subscribe: true, emailConsent: true } })).toBeUndefined();
    await deliver();
    expect(db.prepare("select count(*) as n from applications").get()).toEqual({ n: 1 });
  });

  it("an applicant already on the imported list is not re-sent", async () => {
    db.prepare("insert into newsletter_subscribers (legacy_id, email, source, consent) values ('newsletter-9', 'new@x.test', 'beehiiv', null)").run();
    apply({ newsletter: { subscribe: true, emailConsent: true } });
    await deliver();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("missedOptIns (backfill after the keys were missing)", () => {
  const yes = { newsletter: { subscribe: true, emailConsent: true } };
  const store = (email: string, answers: Record<string, unknown>) => submitApplication({ db, actor: null }, sampleApplication(email, { fullName: email, answers }))!;

  it("lists site opt-ins never recorded, once per address; skips no-consent, imported and already-known rows", async () => {
    vi.stubEnv("BEEHIIV_API_KEY", ""); // the keys were missing: the opt-in went nowhere and recorded nothing
    optInApplicant(db, store("Lost@x.test", yes));
    store("lost@x.test", yes);
    store("no@x.test", { newsletter: { subscribe: false } });
    // An imported application: the import writes it, with its legacy id (the form never sends one).
    db.prepare("insert into applications (email, full_name, answers) values ('old@x.test', 'old@x.test', ?)").run(JSON.stringify({ ...yes, legacy: { id: "crm-1" } }));
    store("known@x.test", yes);
    db.prepare("insert into newsletter_subscribers (legacy_id, email, source, consent) values ('newsletter-1', 'known@x.test', 'beehiiv', null)").run();
    expect(missedOptIns(db).map((s) => s.email)).toEqual(["Lost@x.test"]);

    vi.stubEnv("BEEHIIV_API_KEY", "test-key-not-a-secret");
    for (const missed of missedOptIns(db)) optInApplicant(db, missed, true);
    await deliver();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)).toMatchObject({
      email: "lost@x.test", send_welcome_email: false, double_opt_override: "off", reactivate_existing: false,
    });
    expect(missedOptIns(db)).toEqual([]); // queued once: a second run queues nothing
  });
});

describe("sendUnsubscribe (an erased person, task M-8b)", () => {
  const base = "https://api.beehiiv.com/v2/publications/pub_test-1/subscriptions";
  const calls = () => fetchMock.mock.calls.map(([url, init]) => [String(url), (init as RequestInit | undefined)?.method ?? "GET"]);

  it("finds her subscription by address and deletes it", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ data: { id: "sub_abc-1" } })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await sendUnsubscribe("rosa+n@x.test")).toEqual({ sent: true });
    expect(calls()).toEqual([[`${base}/by_email/rosa%2Bn%40x.test`, "GET"], [`${base}/sub_abc-1`, "DELETE"]]);
    const [, init] = fetchMock.mock.calls[1]!;
    expect((init as RequestInit).headers).toEqual({ Authorization: "Bearer test-key-not-a-secret" });
  });

  it("is done when Beehiiv has no subscription for her, or it went meanwhile", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 404 }));
    expect(await sendUnsubscribe("rosa@x.test")).toEqual({ sent: true });
    fetchMock.mockResolvedValueOnce(Response.json({ data: { id: "sub_1" } })).mockResolvedValueOnce(new Response("{}", { status: 404 }));
    expect(await sendUnsubscribe("rosa@x.test")).toEqual({ sent: true });
  });

  it("is a failure to retry on any other answer, a thrown fetch, or an id it can't trust; never a delete then", async () => {
    for (const first of [new Response("{}", { status: 500 }), Response.json({ data: {} }), Response.json({ data: { id: "../x" } })]) {
      fetchMock.mockReset().mockResolvedValueOnce(first);
      expect(await sendUnsubscribe("rosa@x.test")).toEqual({ sent: false, reason: "send-failed" });
      expect(calls().filter(([, method]) => method === "DELETE")).toEqual([]);
    }
    fetchMock.mockReset().mockResolvedValueOnce(Response.json({ data: { id: "sub_1" } })).mockResolvedValueOnce(new Response("{}", { status: 429 }));
    expect(await sendUnsubscribe("rosa@x.test")).toEqual({ sent: false, reason: "send-failed" });
    fetchMock.mockReset().mockRejectedValueOnce(new Error("offline"));
    expect(await sendUnsubscribe("rosa@x.test")).toEqual({ sent: false, reason: "send-failed" });
  });

  it("without the keys, calls nothing and says so", async () => {
    vi.stubEnv("BEEHIIV_API_KEY", "");
    expect(await sendUnsubscribe("rosa@x.test")).toEqual({ sent: false, reason: "not-configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("after an account's deletion the worker deletes her at Beehiiv, then her claim", async () => {
    db.prepare("insert into newsletter_subscribers (email, source, consent) values ('rosa@x.test', 'website', 1)").run();
    erasePerson(db, { userId: null, email: "Rosa@x.test" });
    expect(queue()).toEqual([{ kind: "unsubscribe", recipient: "rosa@x.test", body: "{}", status: "erase_queued", attempts: 0, last_error: null }]);
    fetchMock.mockResolvedValueOnce(Response.json({ data: { id: "sub_1" } })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await deliver();
    expect([queue(), rows()]).toEqual([[], []]);
  });
});
