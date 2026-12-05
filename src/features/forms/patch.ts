// What a change to a custom form is, for the server (saveAdminForm) and the admin page alike: a patch over the
// stored form, sent with the version it was read at. Nothing here touches the database, so the browser can import it.
import type { Question } from "./schema";

/** Every field of a form's definition that a save can set. */
export type FormFields = {
  name: string; slug: string; intro: string; thanks: string; closed_message: string; open: boolean; one_per_email: boolean;
  opens_at: string | null; closes_at: string | null; max_responses: number | null; confirm: boolean; questions: Question[];
};
/** Only these change; every field left out stays as stored. */
export type FormPatch = Partial<FormFields>;
/** A new form: a field left out takes its default (open, no schedule, no limit). */
export type CreateFormInput = Pick<FormFields, "name" | "slug" | "questions"> & FormPatch & { id?: undefined };
/** A change to the form `id`, written only while it is still at `expected_version`. */
export type UpdateFormInput = FormPatch & { id: string; expected_version: number };
export type SaveAdminFormInput = CreateFormInput | UpdateFormInput;

/** The 409: the stored form is no longer the version this change was made on. */
export const FORM_CHANGED = "This form changed since you opened it, so this wasn’t saved. Look at the latest version, then make your change again.";
/** What the Questions sheet says, in place of Save, once the stored words are no longer the ones its draft was made on. */
export const SHEET_CHANGED = "This form changed since you opened it, so these changes can’t be saved over it. Copy anything you want to keep, then load the latest version.";
/** The 400 for a change that doesn't say which version it was made on. */
export const VERSION_NEEDED = "Say which version of the form you are changing: send expected_version, the version you read.";

/** Whether a failed save was that refusal. A server function's error reaches the browser as its message alone, so the message is the signal. */
export const isFormChanged = (error: unknown) => (error as { message?: string } | null)?.message === FORM_CHANGED;

/** Whether `latest` still holds what `base` held in each of `fields`: a change made on `base` then undoes nobody's work. */
export const untouched = (base: FormFields, latest: FormFields, fields: readonly (keyof FormFields)[]) =>
  fields.every((field) => JSON.stringify(base[field]) === JSON.stringify(latest[field]));
