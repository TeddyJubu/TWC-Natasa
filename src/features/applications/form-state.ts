// What the /join form keeps and checks in the browser: a local draft of its answers, and every error at once.
import { createContext } from "react";
import { DATE_ERROR, EMAIL, isSigningDate } from "./schema";

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
export type DraftValues = Record<string, string[]>;
export type FieldError = { key: string; targetId: string; question: string; message: string };

/** The errors a form is showing, by field name. Forms that don't provide it keep their native validation. */
export const FieldErrors = createContext<ReadonlyMap<string, string>>(new Map());

const controls = (form: HTMLFormElement) =>
  [...form.elements].filter((el): el is Control => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement);
const isBox = (el: Control): el is HTMLInputElement => el.type === "checkbox" || el.type === "radio";

/** One draft per browser, not per area: switching area keeps the form and its answers. */
const DRAFT_KEY = "twc-join-draft";
/** A draft holds personal details on a possibly shared device, so it doesn't outlive a month. */
const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Given fresh each time: the signature and its date, the marketing opt-in. `Check` boxes (every consent) are skipped below. */
const NEVER_SAVED = new Set(["fax-number", "area", "plan", "signature", "date", "newsletter"]);
const isSaved = (el: Control) => !!el.name && !NEVER_SAVED.has(el.name) && !el.closest(".twc-check");

export function collectDraft(form: HTMLFormElement): DraftValues {
  const values: DraftValues = {};
  for (const el of controls(form).filter(isSaved)) {
    if (isBox(el) ? el.checked : el.value) (values[el.name] ??= []).push(el.value);
  }
  return values;
}

/** Restores saved answers. Text the applicant has already typed stays. */
export function applyDraft(form: HTMLFormElement, values: DraftValues) {
  for (const el of controls(form).filter(isSaved)) {
    const saved = values[el.name];
    if (!saved) continue;
    if (isBox(el)) el.checked = saved.includes(el.value);
    else if (!el.value) el.value = saved[0] ?? "";
  }
}

export function canStoreDrafts(): boolean {
  try {
    localStorage.setItem("twc-join-draft:probe", "1");
    localStorage.removeItem("twc-join-draft:probe");
    return true;
  } catch {
    return false;
  }
}

export function saveDraft(values: DraftValues, now = Date.now()): boolean {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ savedAt: now, values }));
    return true;
  } catch {
    return false;
  }
}

export function readDraft(now = Date.now()): DraftValues | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const { savedAt, values } = JSON.parse(raw) as { savedAt?: unknown; values?: unknown };
    if (typeof savedAt !== "number" || now - savedAt > DRAFT_MAX_AGE_MS || typeof values !== "object" || values === null) {
      localStorage.removeItem(DRAFT_KEY);
      return null;
    }
    return Object.fromEntries(Object.entries(values).flatMap(([name, list]) =>
      (Array.isArray(list) && list.every((v) => typeof v === "string") ? [[name, list as string[]]] : [])));
  } catch {
    return null;
  }
}

/** The idempotency keys her sends went out under, by address, plan and area: kept with the draft, so a send whose answer was lost is still the same send after a reload. */
const SENDS_KEY = "twc-join-sends";
export function savedSends(now = Date.now()): Map<string, string> {
  try {
    const { savedAt, keys } = JSON.parse(localStorage.getItem(SENDS_KEY) ?? "null") as { savedAt: number; keys: [string, string][] };
    return now - savedAt > DRAFT_MAX_AGE_MS ? new Map() : new Map(keys);
  } catch {
    return new Map();
  }
}
export function saveSends(sends: ReadonlyMap<string, string>, now = Date.now()) {
  try {
    localStorage.setItem(SENDS_KEY, JSON.stringify({ savedAt: now, keys: [...sends] }));
  } catch {
    // No storage: the keys last as long as the page.
  }
}

export function clearDrafts() {
  try {
    localStorage.removeItem(DRAFT_KEY);
    localStorage.removeItem(SENDS_KEY);
  } catch {
    // No storage means no draft to clear.
  }
}

/** One error per `Check` box (they can share a name); one per field or choice group otherwise. */
export const checkErrorKey = (name: unknown, value: unknown) => `${String(name)}:${String(value ?? "on")}`;

function messageFor(el: Control): string | null {
  // The signing date: the input's own local-day bounds and the shared rule must both hold.
  if (el.dataset.signingDate !== undefined) return isSigningDate(el.value) && !el.validity.rangeOverflow && !el.validity.rangeUnderflow ? null : DATE_ERROR;
  if (el.validity.customError) return el.validationMessage;
  if (el.type === "checkbox" && el.validity.valueMissing) return "Tick this box to continue.";
  if (el.validity.valueMissing || (el.required && !el.value.trim())) return "Please answer this question.";
  if (el.type === "email" && el.value.trim() && !EMAIL.test(el.value.trim())) return "Enter an email like name@example.com.";
  if (el.validity.typeMismatch) return el.type === "email" ? "Enter an email like name@example.com." : "Enter a full web address, starting with https://.";
  return el.validity.valid ? null : el.validationMessage;
}

export type RequiredCount = { answered: number; required: number };

/**
 * How many of the answers the form requires right now are given, and well-formed: each required field and `Check` box,
 * and each required choice group (`data-required` on its fieldset, answered once a box is ticked). A follow-up counts
 * only while it is open, since it exists only then.
 */
export function countRequired(form: HTMLFormElement): RequiredCount {
  let answered = 0;
  let required = 0;
  for (const el of controls(form)) {
    if (!el.required || !el.willValidate) continue;
    required += 1;
    if (!messageFor(el)) answered += 1;
  }
  for (const group of form.querySelectorAll("fieldset[data-required]")) {
    required += 1;
    if (group.querySelector("input:checked")) answered += 1;
  }
  return { answered, required };
}

/** Every unanswered or malformed field, in page order. */
export function collectErrors(form: HTMLFormElement): FieldError[] {
  return controls(form).flatMap((el) => {
    if (!el.willValidate) return [];
    const message = messageFor(el);
    if (!message) return [];
    return [{ key: el.closest(".twc-check") ? checkErrorKey(el.name, el.value) : el.name, targetId: el.id, question: questionOf(el), message }];
  });
}

const questionOf = (el: Control) => el.closest<HTMLElement>("[data-question]")?.dataset.question ?? el.labels?.[0]?.textContent?.trim() ?? el.name;

/**
 * A shared check's errors (keyed by field name) as the summary lists them, each tied to its field, merged with the
 * browser's own (`native`, which wins for a field both name) in page order. An error with no field goes last.
 */
export function fieldErrorsFrom(form: HTMLFormElement, errors: Record<string, string>, native: FieldError[] = []): FieldError[] {
  const all = controls(form);
  const position = (id: string) => {
    const index = id ? all.findIndex((el) => el.id === id) : -1;
    return index < 0 ? all.length : index;
  };
  const named = new Set(native.map((error) => error.key.split(":")[0]));
  const shared = Object.entries(errors).filter(([key]) => !named.has(key)).map(([key, message]) => {
    const el = all.find((control) => control.name === key);
    return { key, targetId: el?.id ?? "", question: el ? questionOf(el) : "This form", message };
  });
  return [...native, ...shared].map((error, order) => ({ error, order, at: position(error.targetId) }))
    .sort((a, b) => a.at - b.at || a.order - b.order).map((p) => p.error);
}

/** The address of section 3 of the form: "section-3". */
export const sectionId = (n: number) => `section-${n}`;
