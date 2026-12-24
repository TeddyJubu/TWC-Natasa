// Custom forms (migration 0005): the question and answer checks, the table's guards, the public reads, and POST
// /api/forms/<slug> (slug, size, per-visitor-per-form limit, honeypot, closed, one per email, storage).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Email } from "@/server/email";

const sent = vi.hoisted(() => ({ mails: [] as Email[] }));
vi.mock("@/server/email", () => ({ sendEmail: async (mail: Email) => (sent.mails.push(mail), { sent: true }) }));
import { DEMO_FORMS } from "./fixtures";
import { toCsv } from "@/features/admin/format";
import { runOutbox } from "@/server/outbox";
import { adminFormAnswers, adminFormResponses, availability, CLOSED, CLOSED_MESSAGE_MAX, confirmationEmail, FULL, deleteAdminForm, DUPLICATE, formRequest, formResponsesCsv, openForm, responseEntries, saveAdminForm, scheduleTime, setFormOpen } from "./forms.server";
import { FORM_CHANGED, VERSION_NEEDED } from "./patch";
import { checkAnswers, checkQuestions, type Question } from "./schema";
import { choiceValue, newChoice } from "./form-draft";
import { saveForm } from "./store";

let db: DB;
const ctx = () => ({ db, actor: null });
const ADMIN = { id: "a1", email: "admin@x.test" };
const rows = () => db.prepare("select f.slug, r.form_version, r.answers, r.email from custom_form_responses r join custom_forms f on f.id = r.form_id order by r.rowid").all();
const questions = DEMO_FORMS[0]!.questions as Question[];
const good = { name: "Rosa Diaz", email: "Rosa@X.test", coming: "yes" };

beforeEach(() => {
  sent.mails = [];
  db = openDb(":memory:");
  for (const form of DEMO_FORMS) saveForm(db, form);
  const at = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('a1', 'A', 'admin@x.test', 1, ?, ?)`).run(at, at);
  db.prepare("insert into user_roles (user_id, role) values ('a1', 'admin')").run();
});

/** A JSON POST whose body records whether anything read it. */
function post(body: string, headers: Record<string, string> = {}) {
  const state = { read: false };
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.read = true;
      controller.enqueue(bytes);
      controller.close();
    },
  }, { highWaterMark: 0 });
  const request = new Request("http://club.test/api/forms/x", {
    method: "POST", body: stream, duplex: "half",
    headers: { "Content-Type": "application/json", "Content-Length": String(bytes.byteLength), ...headers },
  } as RequestInit);
  return { request, state };
}
let ipCounter = 0;
const send = async (slug: string, body: object, ip = `10.0.0.${++ipCounter}`) => {
  const res = await formRequest(ctx(), post(JSON.stringify(body), { "cf-connecting-ip": ip }).request, slug);
  return { status: res.status, body: res.status === 204 ? undefined : await res.json() as { error: string } };
};

describe("checkQuestions", () => {
  it("keeps a good definition and normalises it", () => {
    expect(checkQuestions([{ key: "name", type: "short", label: " Name " }])).toEqual([{ key: "name", type: "short", label: "Name", required: false }]);
  });

  it.each([
    [[], /1 to 80/],
    [[{ key: "Name", type: "short", label: "x" }], /own key/],
    [[{ key: "a", type: "short", label: "x" }, { key: "a", type: "short", label: "y" }], /own key/],
    [[{ key: "a", type: "file", label: "x" }], /unknown type/],
    [[{ key: "a", type: "short", label: " " }], /label/],
    [[{ key: "a", type: "radio", label: "x" }], /choices/],
    [[{ key: "a", type: "radio", label: "x", choices: [{ value: "A B", label: "x" }] }], /choices/],
    [[{ key: "a", type: "radio", label: "x", choices: [{ value: "a", label: "x" }, { value: "a", label: "y" }] }], /choices/],
  ])("refuses %j", (input, problem) => expect(() => checkQuestions(input)).toThrow(problem));
});

describe("a new choice's value", () => {
  it("is its own, never the one a removed choice of the same name had, and is a value the form can keep", () => {
    const [a, b] = [newChoice(), newChoice()];
    const [first, again] = [choiceValue("Friday night", [], a.seed), choiceValue("Friday night", [], b.seed)];
    expect(first).toMatch(/^friday-night-[a-z0-9]+$/);
    expect(again).not.toBe(first);
    const long = choiceValue("A very long answer that goes on and on well past what a value can hold", [], a.seed);
    expect(checkQuestions([{ key: "when", type: "dropdown", label: "When", required: true, choices: [{ value: first, label: "Friday night" }, { value: long, label: "Long" }] }])).toHaveLength(1);
  });
});

describe("checkAnswers", () => {
  it("refuses a date with no such month or day as a wrong answer, not a failure", () => {
    const when: Question[] = [{ key: "when", type: "date", label: "When", required: true }];
    for (const v of ["2026-13-01", "2026-02-30", "2026-00-10"]) expect(checkAnswers(when, { when: v }), v).toMatchObject({ errors: { when: expect.stringContaining("Please check “When”") } });
    expect(checkAnswers(when, { when: "2026-02-28" })).toMatchObject({ value: { when: "2026-02-28" } });
  });

  it("trims, keeps only the form's questions, de-duplicates picks and lower-cases the email", () => {
    expect(checkAnswers(questions, { ...good, name: " Rosa Diaz ", diet: ["vegan", "vegan"], note: "", "form-id": "x", honeypot: "", status: "approved" }))
      .toEqual({ value: { name: "Rosa Diaz", email: "Rosa@X.test", coming: "yes", diet: ["vegan"] }, email: "rosa@x.test" });
  });

  it("names every problem, one per question", () => {
    expect(checkAnswers(questions, { email: "nope", coming: "perhaps", diet: ["meat"], plus_one: "sure", note: 5 })).toEqual({ errors: {
      name: "Please answer “Your name”.",
      email: "Please check “Email”: it should look like name@example.com.",
      coming: "Please choose one of the options for “Are you coming?”.",
      diet: "Please choose from the options for “Anything we should know?”.",
      plus_one: "Please choose one of the options for “Bringing a guest?”.",
      note: "Please check “Anything else?”.",
    } });
  });

  it.each([
    ["url", "https://x.test/a", "ftp://x.test"], ["phone", "+1 (718) 555-0100", "call me"], ["number", "-12.5", "1e9"],
    ["date", "2026-02-28", "2026-02-30"], ["short", "one line", "two\nlines"],
  ] as const)("checks a %s answer", (type, ok, notOk) => {
    const q: Question[] = [{ key: "a", type, label: "A" }];
    expect(checkAnswers(q, { a: ok })).toEqual({ value: { a: ok }, email: null });
    expect(checkAnswers(q, { a: notOk })).toHaveProperty("errors.a");
  });

  it("refuses an answer over 4,000 characters", () => {
    expect(checkAnswers([{ key: "a", type: "paragraph", label: "A" }], { a: "x".repeat(4001) })).toHaveProperty("errors.a");
  });
});

describe("long answers and answers sent again", () => {
  it("takes every answer at full length in any script, and one response for a send whose answer was lost", async () => {
    const long: Question[] = Array.from({ length: 6 }, (_, i) => ({ key: `q${i}`, type: "paragraph", label: `Q${i}` }));
    saveForm(db, { ...DEMO_FORMS[0]!, id: "demo0077", slug: "long-one", questions: long, old_slugs: [] });
    const body = JSON.stringify({ answers: Object.fromEntries(long.map((q) => [q.key, "字".repeat(4000)])) });
    const count = () => (db.prepare("select count(*) as n from custom_form_responses where form_id = 'demo0077'").get() as { n: number }).n;
    for (let i = 0; i < 2; i++) {
      const { request } = post(body, { "cf-connecting-ip": "192.0.2.88", "idempotency-key": "c".repeat(32) });
      expect((await formRequest(ctx(), request, "long-one")).status).toBe(204);
    }
    expect(count()).toBe(1);
  });
});

describe("answers sent again past the limit", () => {
  it("are answered as the first were, never refused as one too many", async () => {
    const one = async (key: string) => (await formRequest(ctx(), post(JSON.stringify({ answers: { ...good, email: `r${key}@x.test` } }), { "cf-connecting-ip": "192.0.2.89", "idempotency-key": key.repeat(32) }).request, "salon-rsvp")).status;
    for (const key of "0123456789") expect(await one(key)).toBe(204);
    expect([await one("9"), await one("a")]).toEqual([204, 429]);
  });
});

describe("a form changed, or answered at too great a length", () => {
  it("refuses an answer to a question taken off since her page opened, and only then", async () => {
    const say = (body: object) => send("salon-rsvp", { answers: { ...good, gone_now: "A long story" }, ...body });
    const now = openForm(ctx(), { slug: "salon-rsvp" })!.version;
    expect(await say({ version: now + 1 })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/^This form has changed/) } });
    expect((await send("salon-rsvp", { answers: { ...good, gone_now: " " }, version: now + 1 })).status).toBe(204);
  });

  it("names a long answer when all of them together are too long to keep", () => {
    const many: Question[] = Array.from({ length: 18 }, (_, i) => ({ key: `q${i}`, type: "paragraph", label: `Question ${i}` }));
    const answers = (n: number) => Object.fromEntries(many.map((q, i) => [q.key, "x".repeat(i === 4 ? n + 1 : n)]));
    expect(checkAnswers(many, answers(3900))).toEqual({ errors: { q4: expect.stringMatching(/^Please shorten “Question 4” or another long answer: together your answers are [\d,]+ characters over/) } });
    expect(checkAnswers(many, answers(3600))).toHaveProperty("value");
  });
});

describe("custom_forms table", () => {
  it.each(["media", "beacon", "admin", "Bad", "-a", "a-", "a--b", "a_b", "x".repeat(41)])("refuses the slug %s", (slug) => {
    expect(() => saveForm(db, { ...DEMO_FORMS[1]!, id: "demo0009", slug })).toThrow(/CHECK/);
  });

  it("refuses a bad id, a two-line name, and an old name another form owns", () => {
    expect(() => saveForm(db, { ...DEMO_FORMS[1]!, id: "Demo0009", slug: "x9" })).toThrow(/CHECK/);
    expect(() => saveForm(db, { ...DEMO_FORMS[1]!, id: "demo0009", slug: "x9", name: "a\nb" })).toThrow(/CHECK/);
    expect(() => saveForm(db, { ...DEMO_FORMS[1]!, id: "demo0009", slug: "x9", old_slugs: ["salon-rsvp-old"] })).toThrow(/UNIQUE/);
    expect(db.prepare("select count(*) as n from custom_forms").get()).toEqual({ n: 2 });
  });

  it("keeps a form's answers: a form that has any can't be deleted", async () => {
    expect((await send("salon-rsvp", { answers: good })).status).toBe(204);
    expect(() => db.prepare("delete from custom_forms where id = 'demo0001'").run()).toThrow(/FOREIGN KEY/);
  });
});

describe("openForm", () => {
  it("returns an open form with its questions", () => {
    expect(openForm(ctx(), { slug: "salon-rsvp" })).toMatchObject({ slug: "salon-rsvp", name: "Salon RSVP (demo)", closed: null, moved: false, questions });
  });

  it("marks an old name as moved, to the current slug", () => {
    expect(openForm(ctx(), { slug: "salon-rsvp-old" })).toMatchObject({ slug: "salon-rsvp", moved: true });
  });

  it("gives a closed form its words and no questions, and a default thank-you", () => {
    expect(openForm(ctx(), { slug: "old-survey" })).toMatchObject({
      closed: "This survey has closed. Thank you to everyone who answered.", questions: [], thanks: expect.stringMatching(/Thank you/),
    });
    saveForm(db, { ...DEMO_FORMS[1]!, closed_message: "" });
    expect(openForm(ctx(), { slug: "old-survey" })!.closed).toBe(CLOSED);
  });

  it.each([undefined, {}, { slug: "nope" }, { slug: "../etc" }, { slug: 42 }])("is null for %j", (input) => expect(openForm(ctx(), input)).toBeNull());
});

describe("POST /api/forms/<slug>", () => {
  it("stores only the form's answers, with the form's version and the lower-cased email", async () => {
    expect(await send("salon-rsvp", { answers: { ...good, "form-id": "zzz", extra: "x" }, honeypot: "" })).toEqual({ status: 204, body: undefined });
    expect(rows()).toEqual([{ slug: "salon-rsvp", form_version: 1, answers: JSON.stringify({ name: "Rosa Diaz", email: "Rosa@X.test", coming: "yes" }), email: "rosa@x.test" }]);
  });

  it("gives a filled honeypot the same success, with nothing stored", async () => {
    expect((await send("salon-rsvp", { answers: good, honeypot: "http://spam.test" })).status).toBe(204);
    expect(rows()).toEqual([]);
  });

  it("refuses a second answer from the same email when the form asks for one per email", async () => {
    await send("salon-rsvp", { answers: good });
    expect(await send("salon-rsvp", { answers: { ...good, email: " ROSA@x.test " } })).toEqual({ status: 409, body: { error: DUPLICATE, code: "CONFLICT" } });
    expect(rows()).toHaveLength(1);
  });

  it("stores answers sent to an old name on the current form", async () => {
    expect((await send("salon-rsvp-old", { answers: good })).status).toBe(204);
    expect(rows()).toMatchObject([{ slug: "salon-rsvp" }]);
  });

  it("counts an old name and the current one as one form: 10 answers from one address in all (S-11)", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await send(i % 2 ? "salon-rsvp-old" : "salon-rsvp", { answers: { ...good, email: `r${i}@x.test` } }, "10.9.9.9")).status);
    expect(statuses.slice(0, 10).every((s) => s !== 429)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("refuses a closed form (410), an unknown one (404) and bad answers (400)", async () => {
    expect(await send("old-survey", { answers: { feedback: "Hi" } })).toEqual({ status: 410, body: { error: "This survey has closed. Thank you to everyone who answered.", code: "CLOSED" } });
    expect((await send("nope", { answers: good })).status).toBe(404);
    expect(await send("salon-rsvp", { answers: { ...good, coming: "perhaps" } })).toEqual({ status: 400, body: { error: "Please choose one of the options for “Are you coming?”.", code: "BAD_REQUEST" } });
    expect((await send("salon-rsvp", [])).status).toBe(400);
    expect(rows()).toEqual([]);
  });

  it("refuses a bad slug, a body over 512 KB and one without a length before reading it", async () => {
    const bad = post("{}");
    expect((await formRequest(ctx(), bad.request, "../x")).status).toBe(404);
    const big = post(JSON.stringify({ answers: { note: "x".repeat(512 * 1024) } }));
    expect((await formRequest(ctx(), big.request, "salon-rsvp")).status).toBe(413);
    const unsized = post("{}", { "Content-Length": "" });
    expect((await formRequest(ctx(), unsized.request, "salon-rsvp")).status).toBe(411);
    expect([bad.state.read, big.state.read, unsized.state.read]).toEqual([false, false, false]);
  });

  it("allows 10 per visitor per form in 10 minutes, then 429 without reading the body; other forms and visitors go on", async () => {
    saveForm(db, { ...DEMO_FORMS[0]!, one_per_email: false });
    for (let i = 0; i < 10; i++) expect((await send("salon-rsvp", { answers: good }, "192.0.2.1")).status).toBe(204);
    const over = post(JSON.stringify({ answers: good }), { "cf-connecting-ip": "192.0.2.1" });
    expect((await formRequest(ctx(), over.request, "salon-rsvp")).status).toBe(429);
    expect(over.state.read).toBe(false);
    // An old name reaches the same form, so it shares the count (S-11): it is no way round the limit.
    expect((await send("salon-rsvp-old", { answers: good }, "192.0.2.1")).status).toBe(429);
    expect((await send("salon-rsvp", { answers: good }, "192.0.2.2")).status).toBe(204);
  });
});

describe("adminFormResponses", () => {
  it("is admin-only", () => {
    expect(() => adminFormResponses(ctx())).toThrow(/sign in/i);
  });

  it("lists every form by name with its definition, count, newest date and answers under their labels (choices by label)", async () => {
    await send("salon-rsvp", { answers: { ...good, diet: ["vegan", "no-nuts"], plus_one: "no" } });
    const forms = adminFormResponses({ db, actor: ADMIN });
    expect(forms.map((f) => [f.name, f.open, f.total, f.newest_at !== null, f.closed_message, f.one_per_email, f.version, f.questions.length])).toEqual([
      ["Old survey (demo, closed)", false, 0, false, "This survey has closed. Thank you to everyone who answered.", false, 1, 1],
      ["Salon RSVP (demo)", true, 1, true, "", true, 1, 6],
    ]);
    expect(forms[1]!.intro).toMatch(/Made-up form/);
    expect(forms[1]!.responses[0]!.entries).toEqual([
      { key: "name", label: "Your name", value: "Rosa Diaz" },
      { key: "email", label: "Email", value: "Rosa@X.test" },
      { key: "coming", label: "Are you coming?", value: "Yes" },
      { key: "diet", label: "Anything we should know?", value: ["Vegan", "No nuts"] },
      { key: "plus_one", label: "Bringing a guest?", value: "No" },
    ]);
  });

  it("keeps answers to questions a later version removed, under their key", () => {
    expect(responseEntries([{ key: "a", type: "short", label: "A" }], { a: "x", gone: "y" }, 1)).toEqual([
      { key: "a", label: "A", value: "x" }, { key: "gone", label: "gone", value: "y" },
    ]);
  });
});

describe("saveAdminForm", () => {
  const admin = () => ({ db, actor: ADMIN });
  const base = {
    name: "Coffee chat", slug: "coffee-chat", intro: "Say hello.", thanks: "Thanks!",
    closed_message: "Full for now.", open: true, one_per_email: true,
    questions: [
      { key: "name", type: "short" as const, label: "Your name", required: true },
      { key: "email", type: "email" as const, label: "Email", required: true },
    ],
  };

  it("is admin-only", () => {
    expect(() => saveAdminForm(ctx(), base)).toThrow(/sign in/i);
  });

  it("creates a form with a minted id and serves it at /f/<slug>", () => {
    const { id } = saveAdminForm(admin(), base);
    expect(id).toMatch(/^[a-z0-9]{8}$/);
    expect(openForm(ctx(), { slug: "coffee-chat" })).toMatchObject({
      name: "Coffee chat", intro: "Say hello.", thanks: "Thanks!", closed: null, questions: base.questions,
    });
    expect(db.prepare("select version, open, one_per_email from custom_forms where id = ?").get(id))
      .toEqual({ version: 1, open: 1, one_per_email: 1 });
  });

  it("edits a form, bumps version, and keeps the old slug redirecting", async () => {
    const { id } = saveAdminForm(admin(), base);
    await send("coffee-chat", { answers: { name: "Ada", email: "ada@x.test" } });
    saveAdminForm(admin(), {
      ...base, id, expected_version: 1, slug: "coffee-rsvp", name: "Coffee RSVP",
      questions: [...base.questions, { key: "note", type: "paragraph", label: "Note" }],
    });
    expect(openForm(ctx(), { slug: "coffee-rsvp" })).toMatchObject({ name: "Coffee RSVP", moved: false, questions: expect.arrayContaining([{ key: "note", type: "paragraph", label: "Note", required: false }]) });
    expect(openForm(ctx(), { slug: "coffee-chat" })).toMatchObject({ slug: "coffee-rsvp", moved: true });
    expect(db.prepare("select version from custom_forms where id = ?").get(id)).toEqual({ version: 2 });
    expect(adminFormResponses(admin()).find((f) => f.id === id)?.total).toBe(1);
  });

  it("renames away from a slug that is another form's old name, which keeps leading to that form", () => {
    const first = saveAdminForm(admin(), base);
    saveAdminForm(admin(), { id: first.id, expected_version: 1, slug: "coffee-rsvp" });
    const second = saveAdminForm(admin(), { ...base, name: "New coffee" }); // takes the freed name
    saveAdminForm(admin(), { id: second.id, expected_version: 1, slug: "new-coffee" });
    expect(openForm(ctx(), { slug: "new-coffee" })).toMatchObject({ name: "New coffee", moved: false });
    expect(openForm(ctx(), { slug: "coffee-chat" })).toMatchObject({ slug: "coffee-rsvp", moved: true });
  });

  it("refuses a bad slug, a taken slug and questions checkQuestions would refuse", () => {
    expect(() => saveAdminForm(admin(), { ...base, slug: "Bad" })).toThrow(/Slug/);
    expect(() => saveAdminForm(admin(), { ...base, slug: "events" })).toThrow(/keeps “events” for its own pages/);
    expect(() => saveAdminForm(admin(), { ...base, slug: "salon-rsvp" })).toThrow(/already taken/i);
    expect(() => saveAdminForm(admin(), { ...base, slug: "ok-form", questions: [{ key: "a", type: "file", label: "x" }] as never })).toThrow(/unknown type/);
    expect(() => saveAdminForm(admin(), { ...base, id: "nope0001", slug: "ok-form" })).toThrow(/couldn’t find that form/);
  });
});

describe("setFormOpen", () => {
  const admin = () => ({ db, actor: ADMIN });

  it("is admin-only", () => {
    expect(() => setFormOpen(ctx(), { id: "demo0001", open: false })).toThrow(/sign in/i);
  });

  it("closes a form so the public page shows the closed message and POST is refused", async () => {
    setFormOpen(admin(), { id: "demo0001", open: false, message: "Salon is full — try next month." });
    expect(openForm(ctx(), { slug: "salon-rsvp" })).toMatchObject({ closed: "Salon is full — try next month.", questions: [] });
    expect((await send("salon-rsvp", { answers: good })).status).toBe(410);
    expect(adminFormResponses(admin()).find((f) => f.id === "demo0001")).toMatchObject({ open: false, closed_message: "Salon is full — try next month." });
  });

  it("saves the closed message alone without moving a switch another admin has moved, and an emptied one is cleared", () => {
    setFormOpen(admin(), { id: "demo0001", open: false, message: "Closed." });
    setFormOpen(admin(), { id: "demo0001", message: "Back in May." });
    expect(openForm(ctx(), { slug: "salon-rsvp" })).toMatchObject({ closed: "Back in May." });
    setFormOpen(admin(), { id: "demo0001", open: true });
    setFormOpen(admin(), { id: "demo0001", message: "" });
    expect(db.prepare("select open, closed_message from custom_forms where id = 'demo0001'").get()).toEqual({ open: 1, closed_message: "" });
    expect(() => setFormOpen(admin(), { id: "demo0001" })).toThrow(/Invalid open/);
  });

  it("re-opens a form and keeps the last closed message when none is sent", () => {
    setFormOpen(admin(), { id: "demo0002", open: true });
    expect(openForm(ctx(), { slug: "old-survey" })).toMatchObject({ closed: null, questions: expect.any(Array) });
    expect(db.prepare("select open, closed_message from custom_forms where id = 'demo0002'").get())
      .toEqual({ open: 1, closed_message: "This survey has closed. Thank you to everyone who answered." });
  });

  it("refuses an unknown form, a bad open flag and a message over 1,000 characters", () => {
    expect(() => setFormOpen(admin(), { id: "nope0001", open: false })).toThrow(/couldn’t find that form/);
    expect(() => setFormOpen(admin(), { id: "demo0001", open: "yes" })).toThrow(/Invalid open/);
    expect(() => setFormOpen(admin(), { id: "demo0001", open: false, message: "x".repeat(CLOSED_MESSAGE_MAX + 1) })).toThrow(/Invalid message/);
  });
});

describe("Admin activity: a form created, opened or closed (ADM-16)", () => {
  const admin = () => ({ db, actor: ADMIN });
  const logged = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where subject_type = 'form' order by id").all()
    .map((r) => {
      const row = r as { actor_id: string; kind: string; subject_type: string; subject_id: string; detail: string };
      return { ...row, detail: JSON.parse(row.detail) as unknown };
    });
  const questions = [{ key: "name", type: "short" as const, label: "Your name", required: true }];

  it("records a new form with its name and whether it opened", () => {
    const { id } = saveAdminForm(admin(), { name: "Coffee chat", slug: "coffee-chat", open: false, questions });
    expect(logged()).toEqual([{ actor_id: "a1", kind: "form.created", subject_type: "form", subject_id: id, detail: { name: "Coffee chat", open: false } }]);
  });

  it("records the switch only when it moves, from Settings' switch or a save", () => {
    setFormOpen(admin(), { id: "demo0001", open: false });
    setFormOpen(admin(), { id: "demo0001", open: false, message: "Still closed." });
    setFormOpen(admin(), { id: "demo0001", open: true });
    const version = () => (db.prepare("select version from custom_forms where id = 'demo0001'").get() as { version: number }).version;
    saveAdminForm(admin(), { id: "demo0001", expected_version: version(), open: false });
    saveAdminForm(admin(), { id: "demo0001", expected_version: version(), intro: "Hello." });
    const name = (db.prepare("select name from custom_forms where id = 'demo0001'").get() as { name: string }).name;
    expect(logged().map((r) => [r.kind, r.subject_id, r.detail])).toEqual([
      ["form.closed", "demo0001", { name }], ["form.opened", "demo0001", { name }], ["form.closed", "demo0001", { name }],
    ]);
  });

  it("writes nothing when the change is refused", () => {
    expect(() => saveAdminForm(admin(), { id: "demo0001", expected_version: 99, open: false })).toThrow();
    expect(() => setFormOpen(ctx(), { id: "demo0001", open: false })).toThrow();
    expect(logged()).toEqual([]);
  });
});

describe("deleteAdminForm", () => {
  const admin = () => ({ db, actor: ADMIN });
  const count = (table: string) => (db.prepare(`select count(*) as n from ${table} where form_id = 'demo0001'`).get() as { n: number }).n;

  it("is admin-only", () => {
    expect(() => deleteAdminForm(ctx(), { id: "demo0001" })).toThrow(/sign in/i);
  });

  it("deletes the form with its answers and old names, so its link is a 404", async () => {
    expect((await send("salon-rsvp", { answers: good })).status).toBe(204);
    deleteAdminForm(admin(), { id: "demo0001" });
    expect(db.prepare("select actor_id, subject_id, json_extract(detail, '$.name') as name from audit_log where kind = 'form.deleted'").all())
      .toEqual([{ actor_id: ADMIN.id, subject_id: "demo0001", name: expect.any(String) }]);
    expect(db.prepare("select id from custom_forms where id = 'demo0001'").get()).toBeUndefined();
    expect([count("custom_form_responses"), count("custom_form_old_slugs")]).toEqual([0, 0]);
    expect(openForm(ctx(), { slug: "salon-rsvp" })).toBeNull();
    expect(openForm(ctx(), { slug: "salon-rsvp-old" })).toBeNull();
    expect(adminFormResponses(admin()).map((f) => f.id)).toEqual(["demo0002"]);
  });

  it("refuses an unknown or malformed id and deletes nothing", () => {
    expect(() => deleteAdminForm(admin(), { id: "nope0001" })).toThrow(/couldn’t find that form/);
    expect(() => deleteAdminForm(admin(), { id: 7 })).toThrow(/Invalid form/);
    expect(adminFormResponses(admin())).toHaveLength(2);
  });
});

describe("formResponsesCsv", () => {
  const admin = () => ({ db, actor: ADMIN });

  it("is admin-only", () => {
    expect(() => formResponsesCsv(ctx(), { id: "demo0001" })).toThrow(/sign in/i);
  });

  it("exports every answer with BOM, CRLF, labelled choices and a formula guard", async () => {
    await send("salon-rsvp", { answers: { ...good, diet: ["vegan"], note: "=1+1" } });
    const at = (db.prepare("select created_at from custom_form_responses where form_id = 'demo0001'").get() as { created_at: string }).created_at;
    const { filename, csv } = formResponsesCsv(admin(), { id: "demo0001" });
    expect(filename).toMatch(/^salon-rsvp-responses-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csv).toBe(toCsv(
      ["Received (UTC)", "Your name", "Email", "Are you coming?", "Anything we should know?", "Bringing a guest?", "Anything else?"],
      [[at, "Rosa Diaz", "Rosa@X.test", "Yes", "Vegan", "", "=1+1"]],
    ));
  });

  it("a removed choice's label is never put on an answer given after it went", () => {
    const save = (version: number, question: object) => saveForm(db, { id: "demo0006", slug: "day", name: "Day", version, questions: [{ key: "day", label: "Day", ...question } as never] });
    const answer = (version: number) => db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values ('demo0006', ?, '{\"day\":\"fri\"}', null)").run(version);
    save(1, { type: "radio", choices: [{ value: "fri", label: "Friday" }, { value: "sat", label: "Saturday" }] });
    answer(1);
    save(2, { type: "short" });
    answer(2);
    save(3, { type: "short" });
    const { csv } = formResponsesCsv(admin(), { id: "demo0006" });
    expect(csv.match(/"Friday"/g)).toHaveLength(1);
    expect(csv.match(/"fri"/g)).toHaveLength(1);
  });

  it("keeps the label of a choice since removed, in the sheet but not on the public page", () => {
    const choices = [{ value: "vegan", label: "Vegan" }, { value: "vegetarian-ll264", label: "Vegetarian" }];
    let version = 0;
    const save = (list: typeof choices) => saveForm(db, { id: "demo0005", slug: "supper", name: "Supper", version: ++version, questions: [{ key: "diet", type: "radio", label: "Diet", choices: list }] });
    save(choices);
    db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values ('demo0005', 1, ?, null)").run(JSON.stringify({ diet: "vegetarian-ll264" }));
    save(choices.slice(0, 1));
    save(choices.slice(0, 1)); // a later save keeps it too
    expect(formResponsesCsv(admin(), { id: "demo0005" }).csv).toContain('"Vegetarian"');
    expect(openForm(ctx(), { slug: "supper" })!.questions).toEqual([{ key: "diet", type: "radio", label: "Diet", required: false, choices: choices.slice(0, 1) }]);
    save(choices);
    expect(db.prepare("select questions from custom_forms where id = 'demo0005'").get()).toEqual({ questions: expect.not.stringContaining("retired") });
  });

  it("keeps the answers to a question since removed, under its key", async () => {
    saveForm(db, { id: "demo0004", slug: "trimmed", name: "Trimmed", questions: [{ key: "name", type: "short", label: "Your name" }] });
    const put = (answers: unknown) => db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values ('demo0004', 1, ?, null)").run(JSON.stringify(answers));
    put({ name: "Ana", diet: ["vegan", "halal"], note: "=1+1" });
    put({ name: "Bea" });
    const lines = formResponsesCsv(admin(), { id: "demo0004" }).csv.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[0]).toBe('"Received (UTC)","Your name","Removed question (diet)","Removed question (note)"');
    expect(lines[1]).toMatch(/"Ana","vegan, halal","'=1\+1"$/);
    expect(lines[2]).toMatch(/"Bea","",""$/);
  });

  it("keeps a removed question's choices readable, in the sheet and under Answers, until its key is asked again", () => {
    const name = { key: "name", type: "short" as const, label: "Your name" };
    const diet = { key: "diet", type: "checkboxes" as const, label: "Diet", choices: [{ value: "vegan-1a2b", label: "Vegan" }, { value: "halal-3c4d", label: "Halal" }] };
    let version = 0;
    const save = (questions: (typeof name | typeof diet)[]) => saveForm(db, { id: "demo0007", slug: "gone", name: "Gone", version: ++version, questions });
    const removed = () => JSON.parse((db.prepare("select removed_questions from custom_forms where id = 'demo0007'").get() as { removed_questions: string }).removed_questions) as { key: string }[];
    save([name, diet]);
    db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values ('demo0007', 1, ?, null)").run(JSON.stringify({ name: "Ana", diet: ["vegan-1a2b", "halal-3c4d"] }));
    save([name]);
    save([name]); // a later save keeps them too
    const { csv } = formResponsesCsv(admin(), { id: "demo0007" });
    expect(csv).toContain('"Removed question (diet)"');
    expect(csv).toContain('"Vegan, Halal"');
    const words = { key: "diet", label: "diet", value: ["Vegan", "Halal"] };
    expect(adminFormAnswers(admin(), { id: "demo0007", query: "halal" }).items[0]!.entries).toContainEqual(words);
    expect(adminFormResponses(admin()).find((f) => f.id === "demo0007")!.responses[0]!.entries).toContainEqual(words);
    expect(JSON.stringify(openForm(ctx(), { slug: "gone" }))).not.toContain("Vegan");
    // Asked again with one choice fewer: a question once more, the missing choice still named for the old answer.
    save([name, { ...diet, choices: diet.choices.slice(0, 1) }]);
    expect(removed()).toEqual([]);
    expect(formResponsesCsv(admin(), { id: "demo0007" }).csv).toContain('"Vegan, Halal"');
  });

  it("disambiguates duplicate question labels with (key)", () => {
    saveForm(db, {
      id: "demo0003", slug: "dup-labels", name: "Dup labels",
      questions: [
        { key: "a", type: "short", label: "Same" },
        { key: "b", type: "short", label: "Same" },
      ],
    });
    db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values ('demo0003', 1, ?, null)")
      .run(JSON.stringify({ a: "one", b: "two" }));
    const { csv } = formResponsesCsv(admin(), { id: "demo0003" });
    expect(csv.replace(/^\uFEFF/, "").split("\r\n")[0]).toBe('"Received (UTC)","Same (a)","Same (b)"');
  });
});

// A-03: a save used to replace the whole record, so a field that wasn't sent went back to its default, and a save
// made on an old copy put the old copy back.
describe("saveAdminForm: a change is a patch, made on a version", () => {
  const admin = () => ({ db, actor: ADMIN });
  const two = [
    { key: "name", type: "short" as const, label: "Your name", required: true },
    { key: "email", type: "email" as const, label: "Email", required: true },
  ];
  const settled = {
    name: "Supper club", slug: "supper-club", intro: "Come hungry.", thanks: "See you there.", closed_message: "Full this month.",
    open: false, one_per_email: true, confirm: true, opens_at: "2030-01-01T00:00:00.000Z", closes_at: "2030-02-01T00:00:00.000Z",
    max_responses: 5, questions: two,
  };
  const stored = (id: string) => db.prepare(`select name, slug, intro, thanks, closed_message, open, one_per_email, confirm, opens_at, closes_at,
    max_responses, questions, version from custom_forms where id = ?`).get(id) as Record<string, unknown>;
  const refusal = (run: () => unknown) => {
    try { run(); } catch (error) { return { message: (error as Error).message, status: (error as { status?: number }).status }; }
    throw new Error("was not refused");
  };

  it("a rename leaves the switch, the wording, the schedule, the limit and the questions as stored", () => {
    const { id } = saveAdminForm(admin(), settled);
    const before = stored(id);
    saveAdminForm(admin(), { id, expected_version: 1, name: "Supper club RSVP" });
    expect(stored(id)).toEqual({ ...before, name: "Supper club RSVP", version: 2 });
    expect(before).toMatchObject({ open: 0, one_per_email: 1, confirm: 1, max_responses: 5, closes_at: "2030-02-01T00:00:00.000Z", closed_message: "Full this month." });
    expect(openForm(ctx(), { slug: "supper-club" })).toMatchObject({ closed: "Full this month.", questions: [] });
  });

  it("changes exactly the fields sent, one at a time", () => {
    const { id } = saveAdminForm(admin(), settled);
    const changes: [Record<string, unknown>, Record<string, unknown>][] = [
      [{ slug: "supper" }, { slug: "supper" }],
      [{ intro: "Bring a dish." }, { intro: "Bring a dish." }],
      [{ thanks: "" }, { thanks: "" }],
      [{ closed_message: "" }, { closed_message: "" }],
      [{ open: true }, { open: 1 }],
      [{ one_per_email: false }, { one_per_email: 0 }],
      [{ confirm: false }, { confirm: 0 }],
      [{ opens_at: null }, { opens_at: null }],
      [{ closes_at: "" }, { closes_at: null }],
      [{ max_responses: null }, { max_responses: null }],
      [{ questions: two.slice(0, 1) }, { questions: JSON.stringify(two.slice(0, 1)) }],
    ];
    let version = 1;
    for (const [patch, becomes] of changes) {
      const before = stored(id);
      saveAdminForm(admin(), { id, expected_version: version, ...patch });
      expect(stored(id)).toEqual({ ...before, ...becomes, version: ++version });
    }
    expect(openForm(ctx(), { slug: "supper-club" })).toMatchObject({ slug: "supper", moved: true });
  });

  it("two tabs: the second save made on the same version is refused with 409 and writes nothing", () => {
    const { id } = saveAdminForm(admin(), settled);
    // Both tabs read version 1. The first renames the form; the second, still on its old copy, edits the questions.
    saveAdminForm(admin(), { id, expected_version: 1, name: "Supper club RSVP" });
    const after = stored(id);
    expect(refusal(() => saveAdminForm(admin(), { id, expected_version: 1, name: "Supper club", questions: two.slice(0, 1) })))
      .toEqual({ message: FORM_CHANGED, status: 409 });
    expect(stored(id)).toEqual(after);
    // Once it has read the latest version, the same change goes through.
    saveAdminForm(admin(), { id, expected_version: 2, questions: two.slice(0, 1) });
    expect(stored(id)).toMatchObject({ name: "Supper club RSVP", questions: JSON.stringify(two.slice(0, 1)), version: 3 });
  });

  it("a version from the future, or none, is refused too", () => {
    const { id } = saveAdminForm(admin(), settled);
    const before = stored(id);
    expect(refusal(() => saveAdminForm(admin(), { id, expected_version: 2, name: "X" }))).toEqual({ message: FORM_CHANGED, status: 409 });
    for (const expected_version of [undefined, null, "1", 1.5]) {
      expect(refusal(() => saveAdminForm(admin(), { ...settled, id, expected_version, open: true }))).toEqual({ message: VERSION_NEEDED, status: 400 });
    }
    expect(stored(id)).toEqual(before);
  });

  it("opening or closing a form moves its version, so a save made before the switch can't flip it back", () => {
    const { id } = saveAdminForm(admin(), { ...settled, open: true });
    setFormOpen(admin(), { id, open: false });
    expect(stored(id)).toMatchObject({ open: 0, version: 2 });
    expect(refusal(() => saveAdminForm(admin(), { id, expected_version: 1, open: true })).status).toBe(409);
    expect(stored(id)).toMatchObject({ open: 0, version: 2 });
  });

  it("checks the form as it will be stored, and refuses a field of the wrong kind instead of guessing", () => {
    const { id } = saveAdminForm(admin(), settled);
    const before = stored(id);
    // The stored opening time is 1 January 2030: a closing time before it is refused though only one was sent.
    expect(() => saveAdminForm(admin(), { id, expected_version: 1, closes_at: "2029-12-31T00:00:00Z" })).toThrow(/after the opening/);
    for (const field of ["open", "one_per_email", "confirm"]) {
      for (const value of ["true", 1, null]) expect(refusal(() => saveAdminForm(admin(), { id, expected_version: 1, [field]: value })).status).toBe(400);
    }
    expect(() => saveAdminForm(admin(), { id, expected_version: 1, name: "  " })).toThrow(/Invalid name/);
    expect(() => saveAdminForm(admin(), { id, expected_version: 1, slug: "a--b" })).toThrow(/Slug/);
    expect(() => saveAdminForm(admin(), { id, expected_version: 1, questions: [] })).toThrow(/1 to 80/);
    expect(stored(id)).toEqual(before);
  });

  it("a new form still takes its defaults, and needs a name, a slug and questions", () => {
    const { id } = saveAdminForm(admin(), { name: "Bare", slug: "bare", questions: two });
    expect(stored(id)).toMatchObject({
      intro: "", thanks: "", closed_message: "", open: 1, one_per_email: 0, confirm: 0, opens_at: null, closes_at: null, max_responses: null, version: 1,
    });
    expect(() => saveAdminForm(admin(), { slug: "no-name", questions: two })).toThrow(/Invalid name/);
    expect(() => saveAdminForm(admin(), { name: "No slug", questions: two })).toThrow(/Invalid slug/);
    expect(() => saveAdminForm(admin(), { name: "No questions", slug: "no-questions" })).toThrow(/Invalid questions/);
  });
});

describe("schedule, answer limit and confirmation (0015)", () => {
  const admin = () => ({ db, actor: ADMIN });
  const salon = () => adminFormResponses(admin()).find((f) => f.id === "demo0001")!;
  const resave = (patch: Record<string, unknown>) => saveAdminForm(admin(), { id: "demo0001", expected_version: salon().version, ...patch });
  const answer = (email: string) => send("salon-rsvp", { answers: { ...good, email } });
  const base = { open: 1, opens_at: null, closes_at: null, max_responses: null, closed_message: "" };

  it("decides in order: the switch, then the opening time, the closing time and the limit", () => {
    const now = "2026-12-01T12:00:00.000Z";
    const never = () => { throw new Error("counted without a limit"); };
    expect(availability(base, never, now)).toEqual({ state: "open", message: null });
    expect(availability({ ...base, open: 0, opens_at: "2027-01-01T00:00:00.000Z" }, never, now).state).toBe("closed");
    const later = availability({ ...base, opens_at: "2026-12-02T00:00:00.000Z" }, never, now);
    expect(later.state).toBe("scheduled");
    expect(later.message).toMatch(/opens on Tuesday, December 1 at 7:00 PM \(New York time\)/);
    expect(availability({ ...base, closes_at: now }, never, now)).toEqual({ state: "ended", message: CLOSED });
    expect(availability({ ...base, max_responses: 2 }, () => 2, now)).toEqual({ state: "full", message: FULL });
    expect(availability({ ...base, max_responses: 2, closed_message: "Sold out." }, () => 2, now).message).toBe("Sold out.");
    expect(availability({ ...base, max_responses: 2 }, () => 1, now).state).toBe("open");
  });

  it("serves a not-yet-open or ended form without questions, and refuses its answers with 410", async () => {
    resave({ opens_at: new Date(Date.now() + 86_400_000).toISOString() });
    expect(openForm(ctx(), { slug: "salon-rsvp" })!.closed).toMatch(/opens on/);
    expect(openForm(ctx(), { slug: "salon-rsvp" })!.questions).toEqual([]);
    expect((await answer("a@x.test")).status).toBe(410);
    resave({ opens_at: null, closes_at: new Date(Date.now() - 1000).toISOString() });
    expect(salon().state).toBe("ended");
    expect((await answer("a@x.test")).status).toBe(410);
    expect(rows()).toEqual([]);
  });

  it("takes answers up to the limit, then shows the form as full", async () => {
    resave({ max_responses: 2 });
    expect((await answer("a@x.test")).status).toBe(204);
    expect((await answer("b@x.test")).status).toBe(204);
    expect(salon().state).toBe("full");
    expect(await answer("c@x.test")).toEqual({ status: 410, body: { error: FULL, code: "CLOSED" } });
    expect(rows()).toHaveLength(2);
  });

  it("refuses a closing time before the opening time, an unreadable date and a bad limit", () => {
    expect(() => resave({ opens_at: "2027-01-02T00:00:00Z", closes_at: "2027-01-01T00:00:00Z" })).toThrow(/after the opening/);
    expect(() => resave({ opens_at: "next tuesday" })).toThrow(/date we can read/);
    for (const max_responses of [0, 1.5, "10", 100_001]) expect(() => resave({ max_responses })).toThrow(/whole number/);
    resave({ opens_at: "2027-01-01T05:00:00Z", max_responses: 50 });
    expect(salon()).toMatchObject({ opens_at: "2027-01-01T05:00:00.000Z", max_responses: 50, state: "scheduled" });
  });

  it("greets her by her own name, never by a business's or a guest's", async () => {
    const questions = [
      { key: "biz", type: "short", label: "Business name" }, { key: "you", type: "short", label: "Your full name" },
      { key: "email", type: "email", label: "Email", required: true },
    ];
    const slug = "stall";
    const { id } = saveAdminForm(admin(), { name: "Stall", slug, questions, confirm: true });
    await send(slug, { answers: { biz: "Rosa's Bakery", you: "Ana Lima", email: "a@x.test" } });
    saveAdminForm(admin(), { id, expected_version: 1, questions: questions.filter((q) => q.key !== "you") });
    await send(slug, { answers: { biz: "Rosa's Bakery", email: "b@x.test" } });
    const bodies = (db.prepare("select body from outbox order by id").all() as { body: string }[]).map((m) => m.body);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatch(/^Hi Ana,/);
    expect(bodies[1]).not.toContain("Rosa");
  });

  it("emails a confirmation only when the form asks for one, with the form's name and never the answers", async () => {
    expect((await answer("a@x.test")).status).toBe(204);
    await runOutbox(db);
    expect(sent.mails).toEqual([]);
    resave({ confirm: true });
    expect((await send("salon-rsvp", { answers: { ...good, email: "B@X.test", note: "visit https://spam.test" } })).status).toBe(204);
    // Answered before the send (task M-7a): the confirmation is an outbox row until the worker runs.
    expect(sent.mails).toEqual([]);
    await runOutbox(db);
    expect(sent.mails).toHaveLength(1);
    const mail = sent.mails[0]!;
    expect(mail).toMatchObject({ to: "b@x.test", subject: "We got your answers: Salon RSVP (demo)" });
    expect(mail.text).toMatch(/^Hi Rosa,/);
    expect(mail.text).not.toMatch(/spam\.test/);
  });

  it("greets a forged name as 'there' and keeps the subject on one line", () => {
    const mail = confirmationEmail({ to: "a@x.test", name: "http://evil.test", form: "Two\nlines" });
    expect(mail.text).toMatch(/^Hi there,/);
    expect(mail.subject).toBe("We got your answers: Two lines");
  });
});

describe("scheduleTime", () => {
  const read = (value: unknown) => scheduleTime(value, "opening time");
  // Wherever the server is: a zone-less time used to be read on its own clock.
  it.each(["UTC", "Asia/Tokyo"])("reads a time without a zone on New York's clock, with the server in %s", (zone) => {
    vi.stubEnv("TZ", zone);
    try {
      expect(new Date("2027-01-05T18:30").toISOString()).toBe(zone === "UTC" ? "2027-01-05T18:30:00.000Z" : "2027-01-05T09:30:00.000Z");
      // Winter, the two sides of the spring change (March 14, 2027), summer, and the two sides of the autumn one (November 7).
      expect(["2027-01-05T18:30", "2027-03-14T01:30", "2027-03-14T03:30", "2027-07-01 09:00", "2027-11-07T00:30:00", "2027-11-07T02:30"].map(read)).toEqual([
        "2027-01-05T23:30:00.000Z", "2027-03-14T06:30:00.000Z", "2027-03-14T07:30:00.000Z", "2027-07-01T13:00:00.000Z", "2027-11-07T04:30:00.000Z", "2027-11-07T07:30:00.000Z",
      ]);
      expect(read("2027-07-01")).toBe("2027-07-01T04:00:00.000Z");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps the instant of a time that names its zone", () => {
    for (const value of ["2027-07-01T13:00:00.000Z", "2027-07-01T13:00Z", "2027-07-01T09:00-04:00", "2027-07-01 09:00 -0400"]) expect(read(value)).toBe("2027-07-01T13:00:00.000Z");
  });

  it("is none when blank, and refuses what isn't a date", () => {
    for (const value of [undefined, null, ""]) expect(read(value)).toBeNull();
    for (const value of ["soon", "March 5, 2027 7pm", "2027-02-30T10:00", "2027-02-30T10:00:00Z", "2027-03-01T25:00", "2027-03-01T10:00+99:00", 5]) expect(() => read(value)).toThrow("The opening time isn’t a date we can read.");
  });
});

describe("adminFormAnswers", () => {
  const admin = () => ({ db, actor: ADMIN });
  const make = (answers: Record<string, unknown>[]) => {
    const { id } = saveAdminForm(admin(), { name: "Poll", slug: "poll", questions: [
      { key: "name", type: "short", label: "Your name" }, { key: "day", type: "radio", label: "Which day?", choices: [{ value: "a", label: "Monday" }, { value: "b", label: "Friday" }] }, { key: "note", type: "paragraph", label: "Note" },
    ] });
    const add = db.prepare("insert into custom_form_responses (form_id, form_version, answers, email, created_at) values (?, 1, ?, null, ?)");
    answers.forEach((a, n) => add.run(id, JSON.stringify(a), new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString()));
    return id;
  };
  const names = (page: ReturnType<typeof adminFormAnswers>) => page.items.map((r) => r.entries[0]!.value);

  it("searches every answer by its words as shown, then pages what matched, newest first", () => {
    const id = make(Array.from({ length: 120 }, (_, n) => ({ name: `Guest ${n}`, day: n % 40 === 0 ? "b" : "a" })));
    expect(adminFormAnswers(admin(), { id })).toMatchObject({ total: 120, matches: 120, offset: 0, next: 25, items: { length: 25 } });
    const friday = adminFormAnswers(admin(), { id, query: "friday guest", limit: 2 });
    expect(friday).toMatchObject({ total: 120, matches: 3, next: 2 });
    expect(names(friday)).toEqual(["Guest 80", "Guest 40"]);
    const rest = adminFormAnswers(admin(), { id, query: "friday guest", limit: 2, offset: friday.next });
    expect(names(rest)).toEqual(["Guest 0"]);
    expect(rest.next).toBeNull();
    // A question's own words are in every response, so they match none.
    expect(adminFormAnswers(admin(), { id, query: "which" }).matches).toBe(0);
    expect(adminFormAnswers(admin(), { id, offset: 500 })).toMatchObject({ next: null, items: [] });
  });

  it("ends a page before it grows too large, losing no response, and shortens one that is too large alone", () => {
    const id = make(Array.from({ length: 30 }, (_, n) => ({ name: `Guest ${n}`, note: "x".repeat(4000) })));
    const seen: unknown[] = [];
    for (let offset: number | null = 0; offset !== null;) {
      const page = adminFormAnswers(admin(), { id, offset, limit: 50 });
      expect(JSON.stringify(page).length).toBeLessThan(45_000);
      seen.push(...names(page));
      offset = page.next;
    }
    expect(seen).toEqual(Array.from({ length: 30 }, (_, n) => `Guest ${29 - n}`));
    db.prepare("insert into custom_form_responses (form_id, form_version, answers, email, created_at) values (?, 1, ?, null, '2028-01-01T00:00:00.000Z')")
      .run(id, JSON.stringify(Object.fromEntries(Array.from({ length: 15 }, (_, n) => [`old_${n}`, "y".repeat(4000)]))));
    const big = adminFormAnswers(admin(), { id, limit: 1 });
    expect(big).toMatchObject({ next: 1, items: [{ cut: true }] });
    expect(JSON.stringify(big).length).toBeLessThan(10_000);
  });

  it("is an admin's, and names a form that isn't there", () => {
    const id = make([]);
    expect(adminFormAnswers(admin(), { id })).toEqual({ total: 0, matches: 0, offset: 0, next: null, items: [] });
    expect(() => adminFormAnswers(ctx(), { id })).toThrow();
    expect(() => adminFormAnswers(admin(), { id: "nothere1" })).toThrow("That form wasn’t found.");
  });
});
