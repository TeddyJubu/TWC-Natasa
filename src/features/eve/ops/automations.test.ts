// Eve's email automation writes (owner's ask, 2026-12-15): create, change, copy and delete, each a card read back from
// the save itself (rolled back), confirmed by the admin, landing as the builder's own functions do. Nothing she makes
// is switched on, and nothing here sends mail.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { createAutomation, getAutomation, saveAutomation, setAutomationStatus } from "@/features/automations/automations.server";
import { EVE_OPERATIONS } from "../catalog.server";
import { decideProposal, listProposals, propose, resetWriteLimits } from "../eve.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const MEMBER = "00000000-0000-4000-8000-00000000000c";

let db: DB;
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const get = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
/** Every table but Eve's own, to show a card's rehearsal leaves them as they were. */
const stored = () => JSON.stringify((db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> 'eve_proposals' order by name").all() as { name: string }[])
  .map(({ name }) => [name, db.prepare(`select * from "${name}"`).all()]));
const cardFor = async (operation: string, input: unknown) => {
  const before = stored();
  await propose(ctx(), operation, input);
  expect(stored()).toBe(before);
  return (await listProposals(ctx())).at(-1)!;
};
const confirm = async (card: { id: string; seen: string }) => decideProposal(ctx(), card.id, "confirm", card.seen);
const rows = (card: { rows: { label: string; before?: string; after: string }[] }) => Object.fromEntries(card.rows.map((r) => [r.label, r.before === undefined ? r.after : `${r.before} → ${r.after}`]));
const mails = () => get<{ n: number }>("select count(*) as n from outbox").n;
const count = () => get<{ n: number }>("select count(*) as n from automations").n;

/** What Eve writes for "welcome new members, and nudge the ones without a photo after three days". */
const welcomeInWords = () => ({
  nodes: [
    { id: "start", kind: "trigger", config: { trigger: "member.approved" } },
    { id: "welcome", kind: "email", config: { subject: "Welcome, {{first_name}}", body: "We’re glad you’re here.\n\n{{account_link}}" } },
    { id: "pause", kind: "wait", config: { amount: 3, unit: "days" } },
    { id: "photo", kind: "condition", config: { field: "has_photo", value: "" } },
    { id: "nudge", kind: "email", config: { subject: "Add your portrait", body: "Members love to see a face." } },
  ],
  edges: [
    { from: "start", port: "next", to: "welcome" }, { from: "welcome", port: "next", to: "pause" },
    { from: "pause", port: "next", to: "photo" }, { from: "photo", port: "no", to: "nudge" },
  ],
});

beforeEach(() => {
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  vi.stubEnv("APP_URL", "https://club.test");
  resetWriteLimits();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const [id, email] of [[ADMIN, "admin@x.test"], [MEMBER, "rosa@x.test"]]) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`, id, email, now, now);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  run("update profiles set full_name = 'Rosa Member', status = 'approved' where id = ?", MEMBER);
});
afterEach(() => vi.unstubAllEnvs());

describe("create_automation", () => {
  it("shows every step in reading order with each email's words, and lands as a laid-out draft", async () => {
    const card = await cardFor("create_automation", { name: "Welcome", graph: welcomeInWords() });
    expect(card.target).toBeNull();
    expect(card.emails).toBe("");
    expect(rows(card)).toMatchObject({
      Name: "Welcome",
      Status: "Draft (never switched on)",
      "Step 1": "Trigger: A member is approved. Then: Send an email: Welcome, {{first_name}}.",
      "Step 2, email words": "We’re glad you’re here.\n\n{{account_link}}",
      "Step 4": "Yes or no: She has a portrait. Yes: the run ends here. No: Send an email: Add your portrait.",
    });
    expect(card.notes.join(" ")).toMatch(/draft, so it emails nobody/);
    expect(card.notes.join(" ")).toMatch(/Nothing keeps it from being switched on/);

    const done = await confirm(card);
    expect(done).toMatchObject({ ok: true });
    const id = /id ([0-9a-f-]{36})/.exec(done.outcome!.text)![1]!;
    expect(done.outcome!.text).toContain(`/admin/automations/${id}`);
    const a = getAutomation(ctx(), { id });
    expect(a).toMatchObject({ name: "Welcome", status: "draft", problems: [] });
    // Laid out for the canvas: no card on another, the trigger at the top.
    const spots = a.graph.nodes.map((n) => `${n.x},${n.y}`);
    expect(new Set(spots).size).toBe(spots.length);
    expect(a.graph.nodes.find((n) => n.id === "start")).toMatchObject({ x: 80, y: 80 });
    expect(get<{ n: number }>("select count(*) as n from audit_log where kind = 'automation.created'").n).toBe(1);
    expect(mails()).toBe(0);
  });

  it("names the problems that keep a half-drawn one off, and still makes the draft", async () => {
    const card = await cardFor("create_automation", { name: "Half", graph: { nodes: [{ id: "t", kind: "trigger", config: { trigger: "manual" } }, { id: "e", kind: "email", config: { subject: "", body: "Hi {{nickname}}" } }], edges: [] } });
    const notes = card.notes.join(" ");
    expect(notes).toContain("Before it can be switched on:");
    expect(notes).toContain("Step 2: Nothing leads to this step.");
    expect(notes).toContain("{{nickname}}");
    await confirm(card);
    expect(count()).toBe(1);
  });

  it("builds an email automation in words: a new email from an address containing teddy gets gotcha, then mission accomplished after their reply", async () => {
    const graph = {
      nodes: [
        { id: "start", kind: "trigger", config: { trigger: "email.received" } },
        { id: "from-teddy", kind: "condition", config: { field: "sender_email", value: "teddy" } },
        { id: "gotcha", kind: "reply", config: { body: "gotcha" } },
        { id: "their-reply", kind: "wait_reply", config: { amount: 7, unit: "days" } },
        { id: "done", kind: "reply", config: { body: "mission accomplished" } },
      ],
      edges: [
        { from: "start", port: "next", to: "from-teddy" }, { from: "from-teddy", port: "yes", to: "gotcha" },
        { from: "gotcha", port: "next", to: "their-reply" }, { from: "their-reply", port: "next", to: "done" },
      ],
    };
    const card = await cardFor("create_automation", { name: "Reply to teddy", graph });
    expect(rows(card)).toMatchObject({
      Name: "Reply to teddy",
      "Step 1": "Trigger: A new email arrives. Then: Yes or no: Their email address contains “teddy”.",
      "Step 3, reply words": "gotcha",
      "Step 4": "Wait for their reply: Wait up to 7 days for a reply. Then: Reply to the email: mission accomplished.",
      "Step 5, reply words": "mission accomplished",
    });
    expect(card.notes.join(" ")).toMatch(/Nothing keeps it from being switched on/);
    const done = await confirm(card);
    expect(done).toMatchObject({ ok: true });
    const id = /id ([0-9a-f-]{36})/.exec(done.outcome!.text)![1]!;
    expect(getAutomation(ctx(), { id })).toMatchObject({ trigger: "email.received", problems: [], status: "draft" });
  });

  it("refuses a graph it can't read, saying how to write one, and a key it doesn't take", async () => {
    await expect(propose(ctx(), "create_automation", { name: "X", graph: { nodes: [{ id: "Bad Id", kind: "email", config: {} }], edges: [] } }))
      .rejects.toMatchObject({ status: 400, message: expect.stringContaining("Each node needs a unique id") });
    await expect(propose(ctx(), "create_automation", { name: "X", status: "on" })).rejects.toMatchObject({ status: 400 });
    expect(count()).toBe(0);
  });
});

describe("update_automation", () => {
  const draft = () => {
    const { id } = createAutomation(ctx(), { name: "Welcome", graph: { ...welcomeInWords() } });
    // As the builder would have saved it: cards where the admin put them.
    const a = getAutomation(ctx(), { id });
    saveAutomation(ctx(), { id, version: a.version, name: a.name, graph: { ...a.graph, nodes: a.graph.nodes.map((n, i) => ({ ...n, x: 400 + i * 8, y: 400 + i * 160 })) } });
    return getAutomation(ctx(), { id });
  };

  it("shows what moves, keeps each step's place on the canvas, and can be undone", async () => {
    const a = draft();
    const words = welcomeInWords();
    words.nodes[1] = { id: "welcome", kind: "email", config: { subject: "Welcome to the Collective", body: "So glad." } };
    words.nodes.push({ id: "thanks", kind: "email", config: { subject: "Thank you", body: "Lovely portrait." } });
    words.edges.push({ from: "photo", port: "yes", to: "thanks" });
    const card = await cardFor("update_automation", { id: a.id, version: a.version, graph: words });
    expect(card.target).toBe("Automation: Welcome (draft)");
    expect(card.emails).toBe("");
    expect(rows(card)["Step 2, email words"]).toBe("We’re glad you’re here.\n\n{{account_link}} → So glad.");
    // Matched by id: the new Yes step reads as new, and the nudge after it is unchanged but for its number.
    expect(rows(card)["Step 5"]).toBe("None → Send an email: Thank you. Then: the run ends here.");
    expect(card.rows.find((r) => r.label === "Step 6")).toMatchObject({ before: "Send an email: Add your portrait. Then: the run ends here.", after: "Send an email: Add your portrait. Then: the run ends here." });
    expect(rows(card)["Step 4"]).toBe("Yes or no: She has a portrait. Yes: the run ends here. No: Send an email: Add your portrait. → Yes or no: She has a portrait. Yes: Send an email: Thank you. No: Send an email: Add your portrait.");
    await confirm(card);

    const after = getAutomation(ctx(), { id: a.id });
    expect(after.version).toBe(a.version + 1);
    for (const n of a.graph.nodes) expect(after.graph.nodes.find((m) => m.id === n.id)).toMatchObject({ x: n.x, y: n.y });
    const thanks = after.graph.nodes.find((n) => n.id === "thanks")!;
    expect(thanks.y).toBeGreaterThan(a.graph.nodes.find((n) => n.id === "photo")!.y);

    // Undo puts back the name, steps and places it had.
    const made = await decideProposal(ctx(), card.id, "undo");
    const undoCard = (await listProposals(ctx())).find((c) => c.id === made.proposalId)!;
    await confirm(undoCard);
    const back = getAutomation(ctx(), { id: a.id });
    expect(back.graph).toEqual(a.graph);
    expect(back.version).toBe(a.version + 2);
  });

  it("renames alone without touching the steps, and offers only Dismiss when nothing changes", async () => {
    const a = draft();
    const card = await cardFor("update_automation", { id: a.id, version: a.version, name: "New members" });
    expect(card.rows).toEqual([{ label: "Name", before: "Welcome", after: "New members" }]);
    await confirm(card);
    expect(getAutomation(ctx(), { id: a.id })).toMatchObject({ name: "New members", graph: a.graph });
    const same = await cardFor("update_automation", { id: a.id, version: a.version + 1, name: "New members" });
    expect(same.nothing).toBe(true);
  });

  it("refuses a version that has moved on, an input without a change, and a live automation's problems by name", async () => {
    const a = draft();
    await expect(propose(ctx(), "update_automation", { id: a.id, version: a.version - 1, name: "Old" })).rejects.toMatchObject({ status: 409 });
    await expect(propose(ctx(), "update_automation", { id: a.id, version: a.version })).rejects.toMatchObject({ status: 400 });
    setAutomationStatus(ctx(), { id: a.id, on: true });
    const broken = welcomeInWords();
    broken.nodes[1] = { id: "welcome", kind: "email", config: { subject: "", body: "Hi" } };
    await expect(propose(ctx(), "update_automation", { id: a.id, version: a.version, graph: broken }))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining("Step 2: This email needs a subject.") });
    // A live change that has no problems says whom it reaches, and that runs under way keep their version.
    const fine = welcomeInWords();
    fine.nodes[4] = { id: "nudge", kind: "email", config: { subject: "A portrait, please", body: "Members love to see a face." } };
    const card = await cardFor("update_automation", { id: a.id, version: a.version, graph: fine });
    expect(card.target).toBe("Automation: Welcome (on)");
    expect(card.emails).toBe("Members it starts for from now on (when a member is approved) get its emails as changed");
    expect(card.notes.join(" ")).toContain("keep the version they started on");
    await confirm(card);
    expect(getAutomation(ctx(), { id: a.id }).status).toBe("on");
    expect(mails()).toBe(0);
  });
});

describe("duplicate_automation and delete_automation", () => {
  it("copies as a draft, and deletes with its runs after a destructive card", async () => {
    const { id } = createAutomation(ctx(), { name: "Welcome", graph: welcomeInWords() });
    const copy = await cardFor("duplicate_automation", { id });
    expect(rows(copy)).toMatchObject({ "New automation": "Welcome (copy)", Status: "Draft (never switched on)", Steps: "5" });
    const done = await confirm(copy);
    expect(done.outcome!.text).toMatch(/The copy is saved as a draft/);
    expect(count()).toBe(2);

    const gone = await cardFor("delete_automation", { id });
    expect(gone.destructive).toBe(true);
    expect(rows(gone)).toMatchObject({ Automation: "Welcome → Deleted", Runs: "None → None" });
    expect(gone.notes.join(" ")).toContain("can’t be undone");
    await confirm(gone);
    expect(count()).toBe(1);
    expect(get<{ n: number }>("select count(*) as n from audit_log where kind = 'automation.deleted'").n).toBe(1);
    await expect(propose(ctx(), "delete_automation", { id })).rejects.toMatchObject({ status: 404 });
  });

  it("are writes Eve can't run herself: each only becomes a proposal", () => {
    for (const name of ["create_automation", "update_automation", "duplicate_automation", "delete_automation"]) expect(EVE_OPERATIONS[name]!.kind).toBe("write");
    expect(EVE_OPERATIONS.set_automation_status).toBeUndefined();
    expect(EVE_OPERATIONS.enroll_members).toBeUndefined();
  });
});
