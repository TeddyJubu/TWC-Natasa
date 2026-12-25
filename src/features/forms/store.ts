// Server-only: writes a custom form's definition (migration 0005). Relative imports only, so scripts/seed-forms.ts runs
// it under plain Node; the CRM importer and, later, the form builder write through here too.
import { tx, type DB } from "../../server/db.ts";
import { checkQuestions, choicesOf, type Question } from "./schema.ts";

export type FormDefinition = {
  /** The CRM's 8-character id ([a-z0-9]). */
  id: string;
  slug: string;
  name: string;
  intro?: string;
  thanks?: string;
  closed_message?: string;
  questions: unknown;
  version?: number;
  open?: boolean;
  one_per_email?: boolean;
  /** Schedule and cap (0015): ISO UTC times and an answer limit; null or missing is none. */
  opens_at?: string | null;
  closes_at?: string | null;
  max_responses?: number | null;
  /** Email a confirmation to whoever answers (0015). */
  confirm?: boolean;
  /** Names the form used to have; each redirects to `slug`. */
  old_slugs?: string[];
};

/** Creates or replaces a form by id (questions checked here; slug, name and lengths by the table's CHECKs). */
export function saveForm(db: DB, def: FormDefinition): void {
  const questions = checkQuestions(def.questions);
  tx(db, () => {
    // A choice taken off a question keeps its label here, so answers that picked it still read as they did.
    const stored = db.prepare("select questions, removed_questions as removed from custom_forms where id = ?").get(def.id) as { questions: string; removed: string } | undefined;
    // A question taken off is kept too (0093), with its choices, for the same reason; one whose key comes back is a question again.
    const was = new Map((stored ? [...JSON.parse(stored.removed) as Question[], ...JSON.parse(stored.questions) as Question[]] : []).map((q) => [q.key, q]));
    for (const q of questions) {
      const old = was.get(q.key);
      const now = new Set(choicesOf(q).map((c) => c.value));
      const gone = old ? [...choicesOf(old).map((c) => ({ ...c, until: def.version ?? 1 })), ...(old.retired ?? []).filter((r) => !choicesOf(old).some((c) => c.value === r.value))].filter((c) => !now.has(c.value)) : [];
      if (gone.length) q.retired = gone;
      was.delete(q.key);
    }
    db.prepare(`insert into custom_forms (id, slug, name, intro, thanks, closed_message, questions, removed_questions, version, open, one_per_email,
        opens_at, closes_at, max_responses, confirm)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict (id) do update set slug = excluded.slug, name = excluded.name, intro = excluded.intro, thanks = excluded.thanks,
        closed_message = excluded.closed_message, questions = excluded.questions, removed_questions = excluded.removed_questions, version = excluded.version, open = excluded.open,
        one_per_email = excluded.one_per_email,
        opens_at = excluded.opens_at, closes_at = excluded.closes_at, max_responses = excluded.max_responses, confirm = excluded.confirm, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`)
      .run(def.id, def.slug, def.name.trim(), def.intro ?? "", def.thanks ?? "", def.closed_message ?? "", JSON.stringify(questions), JSON.stringify([...was.values()]),
        def.version ?? 1, def.open === false ? 0 : 1, def.one_per_email ? 1 : 0,
        def.opens_at ?? null, def.closes_at ?? null, def.max_responses ?? null, def.confirm ? 1 : 0);
    db.prepare("delete from custom_form_old_slugs where form_id = ?").run(def.id);
    const old = db.prepare("insert into custom_form_old_slugs (slug, form_id) values (?, ?)");
    for (const slug of def.old_slugs ?? []) old.run(slug, def.id);
  });
}
