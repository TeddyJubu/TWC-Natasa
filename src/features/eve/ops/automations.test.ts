// Eve's email automation writes (owner's ask, 2026-12-15): create, change, copy and delete, each a card read back from
// the save itself (rolled back), confirmed by the admin, landing as the builder's own functions do. Nothing she makes
// is switched on, and nothing here sends mail.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { createAutomation, enrollMembers, getAutomation, saveAutomation, setAutomationStatus } from "@/features/automations/automations.server";
import { advanceRuns, inboundMail } from "@/features/automations/engine.server";
import { LIMITS } from "@/features/automations/graph";
import { RECIPES } from "@/features/automations/recipes";
import { previewEmail } from "@/features/automations/story";
import { EVE_OPERATIONS } from "../catalog.server";
import { decideProposal, listProposals, propose, resetWriteLimits, shapeRead } from "../eve.server";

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
      "Step 2, email subject": "Welcome, Maya",
      "Step 2, email words": "We’re glad you’re here.\n\nhttps://club.test/account",
      "Step 4": "Yes or no: She has a portrait. Yes: the run ends here. No: Send an email: Add your portrait.",
    });
    expect(card.notes.join(" ")).toMatch(/draft, so it emails nobody/);
    // As she'll get it, from the builder's own preview, saying whose details those are and for which tags.
    const { subject, body } = welcomeInWords().nodes[1]!.config as { subject: string; body: string };
    expect(previewEmail({ subject, body }, "https://club.test")).toEqual({ subject: rows(card)["Step 2, email subject"], text: rows(card)["Step 2, email words"] });
    expect(card.notes.join(" ")).toContain("made-up member called Maya Rivera would get them. Each member gets her own in place of {{first_name}}, {{account_link}}.");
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
    expect(rows(card)["Step 2, email words"]).toBe("We’re glad you’re here.\n\nhttps://club.test/account → So glad.");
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

  it("keeps a picture she wasn't told to change, names one she adds or takes off, and undoes it", async () => {
    const a = draft();
    const email = (art?: string) => {
      const words = welcomeInWords();
      words.nodes[1] = { id: "welcome", kind: "email", config: { subject: "Hello", body: "So glad.", ...(art === undefined ? {} : { art }) } as never };
      return words;
    };
    const art = () => (getAutomation(ctx(), { id: a.id }).graph.nodes.find((n) => n.id === "welcome")!.config as { art?: string }).art;
    const change = async (graph: object) => {
      const card = await cardFor("update_automation", { id: a.id, version: getAutomation(ctx(), { id: a.id }).version, graph });
      await confirm(card);
      return { id: card.id, picture: rows(card)["Step 2, email picture"] };
    };
    const added = await change(email("come-along"));
    expect([added.picture, art()]).toEqual(["None → Sun and moon", "come-along"]);
    const made = await decideProposal(ctx(), added.id, "undo");
    await confirm((await listProposals(ctx())).find((c) => c.id === made.proposalId)!);
    expect(art()).toBeUndefined();
    await change(email("come-along"));
    const same = email();
    same.nodes[1]!.config = { subject: "Hello again", body: "So glad." };
    expect([(await change(same)).picture, art()]).toEqual([undefined, "come-along"]);
    expect([(await change(email(""))).picture, art()]).toEqual(["Sun and moon → None", undefined]);
    const step = async (config: object) => {
      const card = await cardFor("update_automation_step", { id: a.id, version: getAutomation(ctx(), { id: a.id }).version, nodeId: "welcome", config });
      await confirm(card);
    };
    await step({ art: "map-three" });
    await step({ body: "Glad." });
    expect(art()).toBe("map-three");
    await step({ art: "" });
    expect(art()).toBeUndefined();
    await expect(step({ art: "a-cat" })).rejects.toMatchObject({ status: 400 });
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
    expect(card.emails).toBe("each member approved from now on, with the steps as changed here");
    expect(card.notes.join(" ")).toMatch(/This automation is on, and stays on.*keeps the version they started on/);
    // A new name alone changes nobody's emails, and says it is on all the same.
    const named = await cardFor("update_automation", { id: a.id, version: a.version, name: "New members" });
    expect(named.emails).toBe("");
    expect(named.notes.join(" ")).toContain("This automation is on, and stays on. Its steps and emails don’t change.");
    await confirm(card);
    expect(getAutomation(ctx(), { id: a.id }).status).toBe("on");
    expect(mails()).toBe(0);
  });

  it("refuses another trigger while it is on, whole or by one step, and takes it once it is off", async () => {
    const a = draft();
    setAutomationStatus(ctx(), { id: a.id, on: true });
    const manual = welcomeInWords();
    manual.nodes[0] = { id: "start", kind: "trigger", config: { trigger: "manual" } };
    const step = { id: a.id, version: a.version, nodeId: "start", config: { trigger: "manual" } };
    const why = { status: 409, message: expect.stringContaining("Switch it off first") };
    await expect(propose(ctx(), "update_automation", { id: a.id, version: a.version, graph: manual })).rejects.toMatchObject(why);
    await expect(propose(ctx(), "update_automation_step", step)).rejects.toMatchObject(why);
    setAutomationStatus(ctx(), { id: a.id, on: false });
    await confirm(await cardFor("update_automation_step", step));
    expect(getAutomation(ctx(), { id: a.id }).trigger).toBe("manual");
  });
});

describe("recipes", () => {
  it("lists the page's ready-made ones, and starts a draft from one by its id, named as the page would", async () => {
    const listed = EVE_OPERATIONS.list_automation_recipes!.run(ctx(), {}) as { id: string; steps: string[] }[];
    expect(listed.map((r) => r.id)).toEqual(RECIPES.map((r) => r.id));
    expect(listed.find((r) => r.id === "welcome")!.steps[0]).toContain("Step 1. Trigger: A member is approved.");

    createAutomation(ctx(), { name: "Welcome new members" });
    const card = await cardFor("create_automation", { recipe: "welcome" });
    expect(rows(card)).toMatchObject({ Name: "Welcome new members 2", "Starts from": "Welcome new members", Status: "Draft (never switched on)", "Step 2, email subject": "Welcome, Maya" });
    const id = /id ([0-9a-f-]{36})/.exec((await confirm(card)).outcome!.text)![1]!;
    expect(getAutomation(ctx(), { id })).toMatchObject({ status: "draft", graph: RECIPES.find((r) => r.id === "welcome")!.graph });
  });

  it("refuses a recipe that isn't there, and one sent with a graph", async () => {
    await expect(propose(ctx(), "create_automation", { recipe: "nope" })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("list_automation_recipes") });
    await expect(propose(ctx(), "create_automation", { recipe: "welcome", graph: welcomeInWords() })).rejects.toMatchObject({ status: 400 });
  });
});

describe("one step at a time", () => {
  /** As long as an automation can be: every step a full-length reply or email. */
  const longest = (trigger: string, kind: "email" | "reply") => {
    const steps = Array.from({ length: LIMITS.nodes - 1 }, (_, n) => ({ id: `s${n}`, kind, config: { subject: "s".repeat(LIMITS.subject), body: "w".repeat(LIMITS.body) } }));
    return { nodes: [{ id: "t", kind: "trigger", config: { trigger } }, ...steps], edges: steps.map((s, n) => ({ from: n ? `s${n - 1}` : "t", port: "next", to: s.id })) };
  };

  it.each([["manual", "email"], ["email.received", "reply"]] as const)("reads the longest %s automation as an outline that fits, and each step in full", (trigger, kind) => {
    const { id } = createAutomation(ctx(), { name: "Long", graph: longest(trigger, kind) });
    const read = shapeRead(EVE_OPERATIONS.get_automation!.run(ctx(), { id })) as { outline: string; version: number; graph: { nodes: { id: string; kind: string; name: string }[]; edges: unknown[] } };
    expect(read.outline).toContain("get_automation_step");
    expect(read).toMatchObject({ version: 1 });
    expect(read.graph.nodes).toHaveLength(LIMITS.nodes);
    expect(read.graph.nodes[1]).toEqual({ id: "s0", kind, name: expect.any(String) });
    expect(read.graph.edges).toHaveLength(LIMITS.nodes - 1);
    const step = shapeRead(EVE_OPERATIONS.get_automation_step!.run(ctx(), { id, nodeId: "s7" }));
    expect(step).toMatchObject({ version: 1, step: { number: 9, kind, config: { body: "w".repeat(LIMITS.body) }, arrows: { next: { id: "s8" } } } });
  });

  it("gives a short one whole, and refuses a step that isn't there", () => {
    const { id } = createAutomation(ctx(), { name: "Welcome", graph: welcomeInWords() });
    expect(EVE_OPERATIONS.get_automation!.run(ctx(), { id })).toEqual(getAutomation(ctx(), { id }));
    expect(() => EVE_OPERATIONS.get_automation_step!.run(ctx(), { id, nodeId: "gone" })).toThrow(/isn’t in this automation/);
  });

  it("changes one step of one too long to send whole, shows only it as she'll get it, and can be undone", async () => {
    const { id } = createAutomation(ctx(), { name: "Long", graph: longest("manual", "email") });
    const was = getAutomation(ctx(), { id });
    const card = await cardFor("update_automation_step", { id, version: 1, nodeId: "s3", config: { subject: "Hi {{first_name}}" } });
    expect(card.rows.map((r) => r.label)).toEqual(["Step 5", "Step 5, email subject", "Step 5, email words"]);
    expect(card.rows[1]).toMatchObject({ before: "s".repeat(LIMITS.subject), after: "Hi Maya" });
    expect(card.emails).toBe("");
    await confirm(card);
    const now = getAutomation(ctx(), { id });
    expect(now.version).toBe(2);
    expect(now.graph).toEqual({ ...was.graph, nodes: was.graph.nodes.map((n) => (n.id === "s3" ? { ...n, config: { subject: "Hi {{first_name}}", body: "w".repeat(LIMITS.body) } } : n)) });

    const made = await decideProposal(ctx(), card.id, "undo");
    await confirm((await listProposals(ctx())).find((c) => c.id === made.proposalId)!);
    expect(getAutomation(ctx(), { id }).graph).toEqual(was.graph);
  });

  it("refuses an old version, and a setting the step doesn't take, of the wrong kind or too long", async () => {
    const { id } = createAutomation(ctx(), { name: "Welcome", graph: welcomeInWords() });
    const change = (nodeId: string, config: unknown, version = 1) => propose(ctx(), "update_automation_step", { id, version, nodeId, config });
    await expect(change("welcome", { subject: "Hi" }, 2)).rejects.toMatchObject({ status: 409 });
    for (const [nodeId, config] of [["welcome", {}], ["welcome", { amount: 2 }], ["welcome", { body: 5 }], ["welcome", { body: "w".repeat(LIMITS.body + 1) }], ["pause", { unit: "weeks" }]] as const) {
      await expect(change(nodeId, config)).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Those settings can’t be read") });
    }
    // Another question drops the last one's answer.
    await confirm(await cardFor("update_automation_step", { id, version: 1, nodeId: "photo", config: { field: "member_days", value: "30" } }));
    await confirm(await cardFor("update_automation_step", { id, version: 2, nodeId: "photo", config: { field: "directory_listed" } }));
    expect(getAutomation(ctx(), { id }).graph.nodes.find((n) => n.id === "photo")).toMatchObject({ config: { field: "directory_listed", value: "" } });
  });
});

describe("switch_automation_off and stop_automation_run", () => {
  /** A manual automation that is on, with Rosa waiting three days into it. */
  const running = () => {
    const graph = welcomeInWords();
    graph.nodes[0] = { id: "start", kind: "trigger", config: { trigger: "manual" } };
    const { id } = createAutomation(ctx(), { name: "Welcome", graph });
    setAutomationStatus(ctx(), { id, on: true });
    enrollMembers(ctx(), { id, memberIds: [MEMBER] });
    advanceRuns(db);
    return { id, runId: get<{ id: string }>("select id from automation_runs").id };
  };

  it("switches one off, saying how many runs are held, and offers no Undo, which would switch it on", async () => {
    const { id } = running();
    const card = await cardFor("switch_automation_off", { id });
    expect(rows(card)).toEqual({ Status: "On → Off", "Runs held": "1 run part-way through" });
    expect(card).toMatchObject({ target: "Automation: Welcome (on)", emails: "", destructive: false });
    const done = await confirm(card);
    expect(done.ok).toBe(true);
    expect(done.undo).toBeUndefined();
    expect(getAutomation(ctx(), { id })).toMatchObject({ status: "off", active: 1 });
    expect((await cardFor("switch_automation_off", { id })).nothing).toBe(true);
  });

  it("can't switch one on, whatever it is sent", async () => {
    const { id } = createAutomation(ctx(), { name: "Welcome", graph: welcomeInWords() });
    await expect(propose(ctx(), "switch_automation_off", { id, on: true })).rejects.toMatchObject({ status: 400 });
    for (const status of ["draft", "off"]) {
      run("update automations set status = ? where id = ?", status, id);
      EVE_OPERATIONS.switch_automation_off!.run(ctx(), { id, on: true });
      expect(getAutomation(ctx(), { id }).status).toBe(status);
    }
  });

  it("stops one run, naming the member and the step she is at in the version she started on", async () => {
    const { id, runId } = running();
    const a = getAutomation(ctx(), { id });
    saveAutomation(ctx(), { id, version: a.version, name: a.name, graph: { ...a.graph, nodes: a.graph.nodes.map((n) => (n.id === "pause" ? { ...n, config: { amount: 9, unit: "days" } } : n)) } });
    const card = await cardFor("stop_automation_run", { runId });
    expect(card).toMatchObject({ target: "Member: Rosa Member", destructive: true, emails: "" });
    expect(card.about).toBeUndefined();
    expect(rows(card)).toEqual({ Automation: "Welcome (on)", "Step she is at": "Wait: Wait 3 days", Run: "Waiting → Stopped" });
    expect((await confirm(card)).ok).toBe(true);
    expect(get("select status, node_id from automation_runs where id = ?", runId)).toEqual({ status: "stopped", node_id: null });
    await expect(propose(ctx(), "stop_automation_run", { runId })).rejects.toMatchObject({ status: 409 });
    await expect(propose(ctx(), "stop_automation_run", { runId: "gone" })).rejects.toMatchObject({ status: 404 });
  });

  it("names an email run by its sender's address", async () => {
    const graph = { nodes: [{ id: "t", kind: "trigger", config: { trigger: "email.received" } }, { id: "r", kind: "reply", config: { body: "Hello" } }], edges: [{ from: "t", port: "next", to: "r" }] };
    const { id } = createAutomation(ctx(), { name: "Reply", graph });
    setAutomationStatus(ctx(), { id, on: true });
    inboundMail(db, { id: "m1", thread_id: "t1", internal_date: 1, from_addr: "Teddy <teddy@x.test>", reply_to: "", subject: "Hi", message_id: "<m1@x.test>", refs: "" }, true);
    const card = await cardFor("stop_automation_run", { runId: get<{ id: string }>("select id from automation_runs").id });
    expect(card.target).toBe("Sender: teddy@x.test");
    expect(rows(card)["Step they are at"]).toBe("Trigger: A new email arrives");
    expect((await cardFor("switch_automation_off", { id })).notes.join(" ")).toContain("A reply that arrives while it is off doesn’t move a run on.");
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
    for (const name of ["create_automation", "update_automation", "update_automation_step", "switch_automation_off", "stop_automation_run", "duplicate_automation", "delete_automation"]) expect(EVE_OPERATIONS[name]!.kind).toBe("write");
    expect(EVE_OPERATIONS.set_automation_status).toBeUndefined();
    expect(EVE_OPERATIONS.enroll_members).toBeUndefined();
  });
});
