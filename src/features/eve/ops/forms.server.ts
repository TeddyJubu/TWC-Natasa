// Eve's reads around the forms pages that the catalogue's own form operations don't cover, and the built-in forms'
// Duplicate: a custom form's answers, the built-in forms as templates and the Join form's areas.
import { AREAS } from "@/features/applications/schema";
import { adminFormCopy } from "@/features/form-copy/copy.server";
import { BUILT_IN_INFO, COPY_FORMS, isCopyForm, type CopyForm } from "@/features/form-copy/manifest";
import { BUILT_IN_COPIES } from "@/features/forms/built-in-copies";
import { copyName, copyOf, freeSlug, slugFrom, type FormSource } from "@/features/forms/form-draft";
import { adminFormAnswers, saveAdminForm } from "@/features/forms/forms.server";
import type { CreateFormInput } from "@/features/forms/patch";
import type { Ctx } from "@/server/context.server";
import { requireAdmin } from "@/server/guard";
import { bad, isObject } from "@/server/validate";
import { newFormCard, text } from "../cards.server";
import { readWhole, write, type EveOperation } from "../define.server";

const BUILT_IN = COPY_FORMS.map((form) => `"${form}"`).join(" | ");

function templateOf(input: unknown): FormSource & { form: CopyForm } {
  const form = isObject(input) ? input.form : undefined;
  if (!isCopyForm(form)) throw bad("form");
  return { form, name: BUILT_IN_INFO[form].title, ...BUILT_IN_COPIES[form] };
}
/** The form a copy makes: the page's Duplicate, with the name and web address it would suggest where none is sent. */
function copied(db: Ctx["db"], input: unknown): CreateFormInput {
  const from = templateOf(input);
  const sent = isObject(input) ? input : {};
  for (const key of ["name", "slug"]) if (sent[key] !== undefined && typeof sent[key] !== "string") throw bad(key);
  const name = text(sent.name) || copyName(from);
  const taken = db.prepare("select slug from custom_forms union select slug from custom_form_old_slugs").all() as { slug: string }[];
  return copyOf(from, name, text(sent.slug) || freeSlug(slugFrom(name), taken.map((f) => f.slug)));
}

export const FORM_OPS: Record<string, EveOperation> = {
  list_form_responses: readWhole("forms", "Read and search a custom form's answers, newest first", "{ id, query?, offset?, limit?: 1-50 } (query keeps the responses whose answers contain every word, out of all of them; next is the offset to read on from, null at the end; cut: true marks a response whose long answers are shortened)",
    (c, i) => adminFormAnswers(c, i)),
  get_form_template: readWhole("forms", "Read a built-in form as a template for a custom one", `{ form: ${BUILT_IN} }`,
    (c, i) => { requireAdmin(c.db, c.actor); return templateOf(i); }),
  copy_built_in_form: write("forms", "Make a custom form from a built-in one", `{ form: ${BUILT_IN}, name?, slug? } (a closed draft at /f/<slug>; get_form_template shows what it copies, and update_form changes it afterwards)`,
    (c, i) => saveAdminForm(c, copied(c.db, i)), {
      card: {
        rehearse: true, keys: ["form", "name", "slug"],
        describe: (c, i) => newFormCard(copied(c.db, i), [
          `A copy of the built-in ${BUILT_IN_INFO[templateOf(i).form].title} form, which stays as it is. Consent statements and the newsletter sign-up aren’t copied.`,
        ]),
      },
    }),
  // As the Join form's page shows its areas: the link that skips the choice, and the question it asks in today's words.
  list_join_areas: readWhole("forms", "List the Join form's areas, each with its link and its own question", "{} (plain /join asks for the area first)", (c: Ctx) => {
    const changed = adminFormCopy(c, "application");
    return AREAS.map((a) => ({ id: a.id, name: a.name, link: a.href, question: changed[a.connection] ?? a.connection }));
  }),
};
