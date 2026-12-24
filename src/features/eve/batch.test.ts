import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { AccessError } from "@/server/guard";
import { BATCH_MAX, DECISION_BYTES } from "./limits";
import { card } from "./cards.server";
import { batchOperation, BATCH_OPERATION } from "./batch.server";
import { EVE_OPERATIONS } from "./catalog.server";
import { decideProposal, eveCatalog, listProposals, listUndos, propose, resetWriteLimits } from "./eve.server";
import type { EveOperation } from "./define.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-00000000000c";
const PIA = "00000000-0000-4000-8000-00000000000d";

let db: DB;
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const insert = (sql: string, ...values: (string | number | null)[]) => (db.prepare(`${sql} returning id`).get(...values) as { id: string }).id;
const stored = () => JSON.stringify((db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> 'eve_proposals' order by name").all() as { name: string }[])
  .map(({ name }) => [name, db.prepare(`select * from "${name}"`).all()]));
const cardFor = async (operation: string, input: unknown) => {
  const before = stored();
  await propose(ctx(), operation, input);
  const cards = await listProposals(ctx());
  expect(stored()).toBe(before);
  return cards[cards.length - 1]!;
};
const inbox = (name: string, message = "Hello") =>
  insert("insert into inbox_messages (kind, name, email, topic, message) values ('contact', ?, ?, 'General', ?)", name, `${name.toLowerCase().replace(/\s+/g, ".")}@x.test`, message);

beforeEach(() => {
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  resetWriteLimits();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const [id, email] of [[ADMIN, "admin@x.test"], [ROSA, "rosa@x.test"], [PIA, "pia@x.test"]]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, email, now, now);
  }
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  db.prepare("update profiles set full_name = 'Rosa Member', status = 'approved', neighborhood = null where id = ?").run(ROSA);
  db.prepare("update profiles set full_name = 'Pia Pending', status = 'approved', neighborhood = null where id = ?").run(PIA);
});
afterEach(() => { vi.unstubAllEnvs(); });

it("a Confirm of the largest batch fits the decision route's body limit", () => {
  // The chat sends back the card's seen value: "batch:" + its digest + one 32-character digest per record.
  const seen = `batch:${"f".repeat(32)}:${Array.from({ length: BATCH_MAX }, () => "e".repeat(32)).join(",")}`;
  const body = JSON.stringify({ id: "00000000-0000-4000-8000-000000000000", decision: "confirm", seen });
  expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(DECISION_BYTES);
});

describe("a batch confirm card", () => {
  it("lists every record by name with its own before and after, and confirms them together", async () => {
    const vera = inbox("Vera Visitor", "Do you have room in March?");
    const omar = inbox("Omar Guest", "How do I join?");
    const shown = await cardFor(BATCH_OPERATION, { operation: "archive_message", items: [{ id: vera }, { id: omar }] });
    expect(shown).toMatchObject({
      label: "Change several records at once", target: "2 records: Archive an inbox message", rows: [], emails: "", notifies: false, destructive: false,
      batch: [
        { target: expect.stringContaining("Vera Visitor"), rows: [{ label: "Status", before: "new", after: "archived" }, { label: "Message", after: "Do you have room in March?" }] },
        { target: expect.stringContaining("Omar Guest"), rows: [{ label: "Status", before: "new", after: "archived" }, { label: "Message", after: "How do I join?" }] },
      ],
      notes: expect.arrayContaining(["Each record is read again when you confirm; if any of them changed since this card was made, none of them changes.", "There is no Undo for this batch."]),
    });
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true, outcome: { text: "Made the change to 2 records.", ok: true } });
    expect(db.prepare("select id, status from inbox_messages order by name").all()).toEqual([
      { id: omar, status: "archived" }, { id: vera, status: "archived" },
    ]);
  });

  it("runs each item through its own describe and rehearse, naming the item that fails", async () => {
    const vera = inbox("Vera Visitor");
    await expect(propose(ctx(), BATCH_OPERATION, { operation: "archive_message", items: [{ id: vera }, { id: "missing" }] }))
      .rejects.toThrow("Item 2 (missing): We couldn’t find that message.");
    expect(await listProposals(ctx())).toEqual([]);
    await expect(propose(ctx(), BATCH_OPERATION, { operation: "archive_message", items: [{ id: vera, extra: true }] }))
      .rejects.toThrow("Item 1 (");
    expect(await listProposals(ctx())).toEqual([]);
  });

  it("refuses the whole batch when any item changed since its card was made, and says which item", async () => {
    const vera = inbox("Vera Visitor");
    const omar = inbox("Omar Guest");
    const shown = await cardFor(BATCH_OPERATION, { operation: "archive_message", items: [{ id: vera }, { id: omar }] });
    db.prepare("update inbox_messages set status = 'archived' where id = ?").run(vera);
    await expect(decideProposal(ctx(), shown.id, "confirm", shown.seen))
      .rejects.toThrow(/^This batch can’t be confirmed: .*Vera Visitor.* changed since the card was made\. Nothing was changed\./);
    expect(db.prepare("select status from inbox_messages where id = ?").get(omar)).toEqual({ status: "new" });
    const again = (await listProposals(ctx())).find((item) => item.id === shown.id)!;
    expect(again.batch?.[0]?.rows?.[0]).toEqual({ label: "Status", before: "archived", after: "archived" });
    expect(await decideProposal(ctx(), shown.id, "confirm", again.seen)).toMatchObject({ ok: true });
    expect(db.prepare("select status from inbox_messages where id = ?").get(omar)).toEqual({ status: "archived" });
  });

  it("refuses the whole batch when one item is gone at Confirm, and names the item", async () => {
    const vera = inbox("Vera Visitor");
    const omar = inbox("Omar Guest");
    const shown = await cardFor(BATCH_OPERATION, { operation: "archive_message", items: [{ id: vera }, { id: omar }] });
    db.prepare("delete from inbox_messages where id = ?").run(omar);
    await expect(decideProposal(ctx(), shown.id, "confirm", shown.seen))
      .rejects.toThrow(/^This change can’t be confirmed: Item 2 \(.*\): We couldn’t find that message\./);
    expect(db.prepare("select status from inbox_messages where id = ?").get(vera)).toEqual({ status: "new" });
  });
});

describe("what may be batched", () => {
  it("only quiet operations opt in, never one that notifies, is destructive, or touches payments or mail", async () => {
    const batched = Object.entries(EVE_OPERATIONS).filter(([, op]) => op.batch === true).map(([name]) => name).sort();
    expect(batched).toEqual(expect.arrayContaining(["archive_message", "mark_review_done", "set_member_neighborhood"]));
    for (const name of batched) {
      const op = EVE_OPERATIONS[name]!;
      expect(op.kind, name).toBe("write");
      expect(op.notifies, name).not.toBe(true);
      expect(op.destructive, name).not.toBe(true);
      expect(["payments", "mail"], name).not.toContain(op.area);
      expect(EVE_OPERATIONS[name]!.card?.batch ?? EVE_OPERATIONS[name]!.batch, name).toBe(true);
    }
    for (const name of ["delete_note", "cancel_event", "refund_membership_payment", "change_mail"]) {
      expect(EVE_OPERATIONS[name]!.batch, name).toBeUndefined();
      await expect(propose(ctx(), BATCH_OPERATION, { operation: name, items: [{}] }), name).rejects.toThrow(/can’t be batched/);
    }
    await expect(propose(ctx(), BATCH_OPERATION, { operation: "list_inbox", items: [{}] })).rejects.toThrow("Only a change can be batched");
    await expect(propose(ctx(), BATCH_OPERATION, { operation: BATCH_OPERATION, items: [{}] })).rejects.toThrow("A batch can’t hold another batch");
    expect(eveCatalog().find((op) => op.name === "archive_message")).toMatchObject({ batch: true });
    expect(eveCatalog().find((op) => op.name === "delete_note")).not.toHaveProperty("batch");
  });

  it("runs every item in one transaction where the operation is a database write", () => {
    let calls = 0;
    const fake: EveOperation = {
      kind: "write", area: "people", label: "Change a name", input: "{ id }", batch: true,
      keys: ["id"],
      describe: (_c, i) => card(`Member ${String(i.id)}`, [{ label: "Name", before: "Rosa Member", after: "Changed" }]),
      rehearse: true,
      run: (c, input) => {
        calls++;
        const id = (input as { id?: unknown }).id;
        if (id === "boom") throw new AccessError("Nope.", 409);
        c.db.prepare("update profiles set full_name = 'Changed' where id = ?").run(String(id));
      },
    };
    const batch = batchOperation({ fake });
    expect(() => batch.run(ctx(), { operation: "fake", items: [{ id: ROSA }, { id: "boom" }] })).toThrow("Item 2 (boom): Nope.");
    expect(calls).toBe(2);
    expect(db.prepare("select full_name from profiles where id = ?").get(ROSA)).toEqual({ full_name: "Rosa Member" });
  });
});

describe("Undo for a batch", () => {
  it("undoes every item when each item's operation has an Undo", async () => {
    const hoods = (db.prepare("select name from neighborhoods order by name limit 2").all() as { name: string }[]).map((row) => row.name);
    const [first, second] = hoods;
    const shown = await cardFor(BATCH_OPERATION, { operation: "set_member_neighborhood", items: [{ id: ROSA, neighborhood: first }, { id: PIA, neighborhood: second }] });
    expect(shown.notes).not.toContain("There is no Undo for this batch.");
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true, undo: true });
    expect(db.prepare("select id, neighborhood from profiles where id in (?, ?) order by id").all(ROSA, PIA)).toEqual([
      { id: ROSA, neighborhood: first }, { id: PIA, neighborhood: second },
    ]);
    expect(listUndos(ctx())).toContainEqual({ id: shown.id, label: "Change several records at once", text: expect.stringContaining("2 records: Set a member's neighborhood") });
    const undone = await decideProposal(ctx(), shown.id, "undo");
    const inverse = (await listProposals(ctx())).find((item) => item.id === undone.proposalId)!;
    expect(inverse).toMatchObject({
      label: "Change several records at once",
      batch: [
        { target: expect.stringContaining("Rosa Member"), rows: [{ label: "Neighborhood", before: first, after: "None" }] },
        { target: expect.stringContaining("Pia Pending"), rows: [{ label: "Neighborhood", before: second, after: "None" }] },
      ],
    });
    expect(await decideProposal(ctx(), undone.proposalId!, "confirm", inverse.seen)).toMatchObject({ ok: true });
    expect(db.prepare("select neighborhood from profiles where id in (?, ?)").all(ROSA, PIA)).toEqual([{ neighborhood: null }, { neighborhood: null }]);
  });

  it("undoes the rest when one record already had the change", async () => {
    const [hood] = (db.prepare("select name from neighborhoods order by name limit 1").all() as { name: string }[]).map((row) => row.name);
    db.prepare("update profiles set neighborhood = ? where id = ?").run(hood!, PIA);
    const shown = await cardFor(BATCH_OPERATION, { operation: "set_member_neighborhood", items: [{ id: ROSA, neighborhood: hood }, { id: PIA, neighborhood: hood }] });
    expect(shown.notes).not.toContain("There is no Undo for this batch.");
    expect(await decideProposal(ctx(), shown.id, "confirm", shown.seen)).toMatchObject({ ok: true, undo: true });
    const undone = await decideProposal(ctx(), shown.id, "undo");
    const inverse = (await listProposals(ctx())).find((item) => item.id === undone.proposalId)!;
    await decideProposal(ctx(), undone.proposalId!, "confirm", inverse.seen);
    expect(db.prepare("select id, neighborhood from profiles where id in (?, ?) order by id").all(ROSA, PIA)).toEqual([{ id: ROSA, neighborhood: null }, { id: PIA, neighborhood: hood }]);
  });

  it("says when there is no Undo, and offers none", async () => {
    const vera = inbox("Vera Visitor");
    const shown = await cardFor(BATCH_OPERATION, { operation: "archive_message", items: [{ id: vera }] });
    expect(shown.notes).toContain("There is no Undo for this batch.");
    const done = await decideProposal(ctx(), shown.id, "confirm", shown.seen);
    expect(done).toMatchObject({ ok: true });
    expect(done).not.toHaveProperty("undo");
    await expect(decideProposal(ctx(), shown.id, "undo")).rejects.toMatchObject({ status: 409 });
  });
});

describe("batch limits", () => {
  it(`holds at most ${BATCH_MAX} items`, async () => {
    const item = { memberId: ROSA, body: "A note" };
    await expect(propose(ctx(), BATCH_OPERATION, { operation: "add_note", items: Array.from({ length: BATCH_MAX + 1 }, () => item) }))
      .rejects.toThrow(`A batch can hold at most ${BATCH_MAX} records.`);
    await expect(propose(ctx(), BATCH_OPERATION, { operation: "add_note", items: [] })).rejects.toThrow("A batch needs at least one record.");
  });

  it("counts every item as a card toward the changes prepared and confirmed limits", async () => {
    const batch = { operation: "add_note", items: Array.from({ length: BATCH_MAX }, () => ({ memberId: ROSA, body: "A note" })) };
    const { proposalId } = await propose(ctx(), BATCH_OPERATION, batch);
    for (let n = 0; n < 10; n++) await propose(ctx(), "add_note", { memberId: ROSA, body: `n${n}` });
    await expect(propose(ctx(), "add_note", { memberId: ROSA, body: "one more" })).rejects.toMatchObject({ status: 429, message: expect.stringMatching(/60 changes prepared/) });
    // Confirming the batch costs its 50 cards; ten single confirms cost the rest, so the next confirm is over the limit.
    await expect(decideProposal(ctx(), proposalId, "confirm", "wrong")).rejects.toThrow(/no longer what its card said/);
    const singles = (await listProposals(ctx())).filter((item) => item.id !== proposalId);
    expect(singles).toHaveLength(10);
    for (const item of singles) await expect(decideProposal(ctx(), item.id, "confirm", "wrong")).rejects.toThrow(/no longer what its card said/);
    await expect(decideProposal(ctx(), proposalId, "confirm", (await listProposals(ctx())).find((item) => item.id === proposalId)!.seen))
      .rejects.toMatchObject({ status: 429, message: expect.stringMatching(/60 changes confirmed.*Nothing was changed, and the card is still here\./) });
    expect((db.prepare("select count(*) as n from admin_notes").get() as { n: number }).n).toBe(0);
  });
});
