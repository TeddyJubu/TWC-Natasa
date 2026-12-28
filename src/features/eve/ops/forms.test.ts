// Eve's built-in forms: their wording as keys save_form_wording takes, the template and the copy made from it, and the
// Join form's areas as its page shows them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { AREAS } from "@/features/applications/schema";
import { COPY_FIELDS, COPY_FORMS } from "@/features/form-copy/manifest";
import { BUILT_IN_COPIES } from "@/features/forms/built-in-copies";
import { EVE_OPERATIONS } from "../catalog.server";
import { decideProposal, listProposals, propose, resetWriteLimits } from "../eve.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
let db: DB;
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const read = <T,>(operation: string, input: unknown = {}) => EVE_OPERATIONS[operation]!.run(ctx(), input) as T;
const confirm = async (operation: string, input: unknown) => {
  await propose(ctx(), operation, input);
  const card = (await listProposals(ctx())).at(-1)!;
  return { card, done: await decideProposal(ctx(), card.id, "confirm", card.seen) };
};

beforeEach(() => {
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  resetWriteLimits();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', 'admin@x.test', 1, ?, ?)`).run(ADMIN, now, now);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
});
afterEach(() => vi.unstubAllEnvs());

it("a form's wording lists every text with its default, which is the key that changes it", async () => {
  type Text = { group: string; default: string; current: string };
  const first = COPY_FIELDS.contact[0]!;
  const before = read<Text[]>("get_form_wording", { form: "contact" });
  expect(before).toEqual(COPY_FIELDS.contact.map((f) => ({ group: f.group, default: f.text, current: f.text })));
  expect((await confirm("save_form_wording", { form: "contact", values: { [before[0]!.default]: "Hello, neighbor" } })).done).toMatchObject({ ok: true });
  expect(read<Text[]>("get_form_wording", { form: "contact" })[0]).toEqual({ group: first.group, default: first.text, current: "Hello, neighbor" });
  expect(() => read("get_form_wording", { form: "newsletter" })).toThrow("Invalid form.");
});

it.each(COPY_FORMS)("the %s form is read as a template and copied as the page's Duplicate makes it: a closed draft", async (form) => {
  const template = read<{ name: string; questions: unknown[] }>("get_form_template", { form });
  expect(template).toEqual({ form, name: expect.any(String), ...BUILT_IN_COPIES[form] });
  const { card, done } = await confirm("copy_built_in_form", { form });
  expect(card).toMatchObject({ target: null, emails: null, notifies: false, destructive: false });
  expect(card.rows).toEqual(expect.arrayContaining([{ label: "Name", after: `${template.name} (copy)` }, { label: "Open", after: "No" }]));
  expect(card.rows.filter((r) => /^Question \d+$/.test(r.label))).toHaveLength(template.questions.length);
  expect(card.notes).toEqual([expect.stringContaining("Consent statements and the newsletter sign-up aren’t copied.")]);
  expect(done).toMatchObject({ ok: true });
  const made = db.prepare("select * from custom_forms").get() as Record<string, unknown>;
  expect(made).toMatchObject({ name: `${template.name} (copy)`, open: 0, opens_at: null, closes_at: null, intro: BUILT_IN_COPIES[form].intro, thanks: BUILT_IN_COPIES[form].thanks });
  expect(JSON.parse(made.questions as string)).toEqual(BUILT_IN_COPIES[form].questions);
});

it("a second copy of the same form gets the next free address", async () => {
  await confirm("copy_built_in_form", { form: "contact" });
  const first = (db.prepare("select slug from custom_forms").get() as { slug: string }).slug;
  expect((await confirm("copy_built_in_form", { form: "contact" })).done).toMatchObject({ ok: true });
  expect(db.prepare("select slug from custom_forms where slug <> ?").get(first)).toEqual({ slug: `${first}-2` });
});

it("a copy takes the name and address sent, and one that is taken or a form that isn't built in gets no card", async () => {
  expect((await confirm("copy_built_in_form", { form: "contact", name: "Café questions" })).card.rows).toContainEqual({ label: "Web address", after: "/f/cafe-questions" });
  await expect(propose(ctx(), "copy_built_in_form", { form: "contact", name: "Other", slug: "cafe-questions" })).rejects.toThrow("That slug is already taken.");
  await expect(propose(ctx(), "copy_built_in_form", { form: "newsletter" })).rejects.toThrow("Invalid form.");
  await expect(propose(ctx(), "copy_built_in_form", { form: "contact", open: true })).rejects.toThrow("doesn’t take “open”");
});

it("the Join areas give each link and its question as the page words it now", async () => {
  const queens = AREAS.find((a) => a.id === "queens")!;
  await confirm("save_form_wording", { form: "application", values: { [queens.connection]: "How do you know Queens?" } });
  const areas = read<{ id: string; link: string; question: string }[]>("list_join_areas");
  expect(areas).toEqual(AREAS.map((a) => ({ id: a.id, name: a.name, link: a.href, question: a.id === "queens" ? "How do you know Queens?" : a.connection })));
});
