// Server-only: custom forms at /f/<slug> (migration 0005). Anyone reads an open form and sends answers (POST
// /api/forms/<slug>: size, per-visitor-per-form limit, honeypot); only admins open/close forms, create/edit
// definitions through saveForm, read answers and download CSV (requireAdmin).
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { logAudit } from "@/server/audit-log";
import { AccessError, requireAdmin } from "@/server/guard";
import { replays } from "@/server/replays";
import { checkSize, clientIp, HttpError, rateLimit, respond } from "@/server/request";
import { bad, isObject, str } from "@/server/validate";
import { toCsv, type AnswerEntry } from "@/features/admin/format";
import { wallToIso } from "@/features/cal/time";
import { confirmFooter, confirmSubmitter, firstName, oneLine } from "@/server/notify";
import { checkAnswers, choicesOf, type Answers, type Question } from "./schema";
import { FORM_CHANGED, VERSION_NEEDED } from "./patch";
import { saveForm } from "./store";
import { tellFormAnswer } from "@/features/notifications/tell.server";

export const CLOSED = "This form is closed for now. Thank you for your interest.";
export const THANKS = "Thank you — we’ve got your answers. A person reads every one.";
export const FULL = "This form has all the answers it can take. Thank you for your interest.";
export const DUPLICATE = "We already have an answer from this email address for this form, so we didn’t save this one. If something has changed, email us at hello@thewomenscollective.club.";
/** CRM-100's closed-message cap (the column allows 2,000; the switch keeps the shorter one). */
export const CLOSED_MESSAGE_MAX = 1000;
/** CRM custom-form meta caps (name matches the table; intro/thanks are the old shared limits). */
export const NAME_MAX = 80;
export const INTRO_MAX = 1200;
export const THANKS_MAX = 600;

/** What the /f/<slug> and /f/<slug>/thanks pages need. `moved`: the slug asked for is an old name of `slug`. */
export type PublicForm = { slug: string; name: string; intro: string; thanks: string; closed: string | null; questions: Question[]; /** Sent back with the answers, so a question taken off meanwhile is noticed. */ version: number; moved: boolean };
export type AdminFormResponse = { id: string; created_at: string; entries: AnswerEntry[] };
/** Whether a form takes answers right now: `open` is the admin's switch; the rest are its schedule and cap (0015). */
export type FormState = "open" | "closed" | "scheduled" | "ended" | "full";
export type AdminForm = {
  id: string; name: string; slug: string; open: boolean; closed_message: string; state: FormState;
  opens_at: string | null; closes_at: string | null; max_responses: number | null; confirm: boolean;
  intro: string; thanks: string; one_per_email: boolean; version: number; questions: Question[];
  total: number; newest_at: string | null; responses: AdminFormResponse[];
};
export type CsvExport = { filename: string; csv: string };
export type SavedForm = { id: string };

type Row = {
  id: string; slug: string; name: string; intro: string; thanks: string; closed_message: string; questions: string; removed_questions: string; version: number;
  open: number; one_per_email: number; opens_at: string | null; closes_at: string | null; max_responses: number | null; confirm: number;
};
const SLUG = /^[a-z0-9-]{1,40}$/;
/** Live slug shape (table CHECK + old SLUG_RE): 1–40, no leading/trailing hyphen, no "--". */
const SLUG_SHAPE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** The form behind a current or old slug; the current one wins (OPS-419, OPS-425). */
function formBySlug(db: DB, slug: unknown): { row: Row; moved: boolean } | undefined {
  if (typeof slug !== "string" || !SLUG.test(slug)) return undefined;
  const row = db.prepare("select * from custom_forms where slug = ?").get(slug) as Row | undefined;
  if (row) return { row, moved: false };
  const old = db.prepare("select f.* from custom_form_old_slugs o join custom_forms f on f.id = o.form_id where o.slug = ?").get(slug) as Row | undefined;
  return old && { row: old, moved: true };
}

/** "Tuesday, December 1 at 7:00 PM" in New York, where the club meets. */
export const whenNY = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/, (\d{1,2}:)/, " at $1");

const countAnswers = (db: DB, id: string) => Number((db.prepare("select count(*) as n from custom_form_responses where form_id = ?").get(id) as { n: number }).n);

/**
 * Whether a form takes answers now, and what a visitor sees when it doesn't. The switch wins, then the schedule,
 * then the cap; the page and POST /api/forms/<slug> both ask here, so they can't disagree. `count` is read only
 * when there is a cap.
 */
export function availability(row: Pick<Row, "open" | "opens_at" | "closes_at" | "max_responses" | "closed_message">, count: () => number, now = new Date().toISOString()): { state: FormState; message: string | null } {
  const closedWords = row.closed_message || CLOSED;
  if (!row.open) return { state: "closed", message: closedWords };
  if (row.opens_at && now < row.opens_at) return { state: "scheduled", message: `This form opens on ${whenNY(row.opens_at)} (New York time). Please come back then.` };
  if (row.closes_at && now >= row.closes_at) return { state: "ended", message: closedWords };
  if (row.max_responses !== null && count() >= row.max_responses) return { state: "full", message: row.closed_message || FULL };
  return { state: "open", message: null };
}

/** A form for its public pages, or null for a name no form has. A closed form keeps its name and thank-you, not its questions. */
export function openForm({ db }: Ctx, input: unknown): PublicForm | null {
  const found = formBySlug(db, isObject(input) ? input.slug : undefined);
  if (!found) return null;
  const { row, moved } = found;
  const closed = availability(row, () => countAnswers(db, row.id)).message;
  return { slug: row.slug, name: row.name, intro: row.intro, thanks: row.thanks || THANKS, closed, questions: closed ? [] : (JSON.parse(row.questions) as Question[]).map(({ retired: _retired, ...q }) => q), version: row.version, moved };
}

const isBot = (input: Record<string, unknown>) => input.honeypot !== undefined && input.honeypot !== "" && input.honeypot !== null;

/**
 * Checks and stores one answer: `{ answers: { <question key>: … }, honeypot }`. A filled honeypot gets the same
 * success with nothing stored (OPS-195, OPS-242). Answers sent to an old name land on the form (a page opened before
 * a rename). node:sqlite is synchronous, so the one-per-email check and the insert can't interleave with another request.
 */
export function submitResponse({ db }: Ctx, slug: string, input: unknown): Confirmation | null {
  if (!isObject(input)) throw bad("answers");
  if (isBot(input)) return null;
  const found = formBySlug(db, slug);
  if (!found) throw new HttpError("We couldn’t find that form.", 404);
  const { row } = found;
  const closed = availability(row, () => countAnswers(db, row.id)).message;
  if (closed) throw new HttpError(closed, 410);
  const answers = isObject(input.answers) ? input.answers : {};
  const asked = JSON.parse(row.questions) as Question[];
  // She answered a question an admin has taken off since: her page draws the form again and shows her those words,
  // rather than thank her for answers it dropped.
  if (typeof input.version === "number" && input.version !== row.version
    && Object.entries(answers).some(([key, a]) => (typeof a === "string" ? a.trim() : Array.isArray(a) && a.length) && !asked.some((q) => q.key === key))) {
    throw new AccessError("This form has changed since you opened it, so your answers weren’t sent. Reload the page to see it as it is now.", 400);
  }
  const checked = checkAnswers(asked, answers);
  if ("errors" in checked) throw new AccessError(Object.values(checked.errors)[0]!, 400);
  if (row.one_per_email && checked.email
    && db.prepare("select 1 from custom_form_responses where form_id = ? and email = ?").get(row.id, checked.email)) {
    throw new HttpError(DUPLICATE, 409);
  }
  db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values (?, ?, ?, ?)")
    .run(row.id, row.version, JSON.stringify(checked.value), checked.email);
  tellFormAnswer(db, row.id);
  if (!row.confirm || !checked.email) return null;
  const questions = JSON.parse(row.questions) as Question[];
  // Her own name only: "Business name" or "Name of your guest" is somebody else's.
  const nameKey = questions.find((q) => q.type === "short" && /^(what(’|')?s |what is )?(your |my )?(full |first |first and last |first & last )?name\s*(\(.*\))?\s*[?:*]*$/i.test(q.label.trim()))?.key;
  const name = nameKey && typeof checked.value[nameKey] === "string" ? checked.value[nameKey] as string : "";
  return { to: checked.email, name, form: row.name };
}

/** Who to thank after a stored answer, when the form asks for it (CRM-141). */
export type Confirmation = { to: string; name: string; form: string };

/**
 * The "we got your answers" email. Only the form's name (an admin's words) and a checked first name go in, never the
 * answers themselves: anyone can type any address into a form, so this mail must be useless as a relay.
 */
export function confirmationEmail({ to, name, form }: Confirmation) {
  const title = oneLine(form);
  const text = [
    `Hi ${firstName(name)},`, "",
    `Thanks for filling in “${title}”. We’ve got your answers, and a person reads every one.`, "",
    confirmFooter(`“${title}” form`),
  ].join("\n");
  return { to, subject: `We got your answers: ${title}`, text };
}

// ponytail: 10 per visitor per form per 10 minutes, in memory (see rateLimit). The old service counted only stored
// answers (OPS-479); this counts every POST, which only matters to someone resending a refused form 10 times.
// Per address: 10 answers to any one form, 30 across forms, so a new slug earns no more tries.
const limit = rateLimit(30, 10 * 60 * 1000, { perResource: 10 });

/** Room for a long form answered at full length in any script (a Chinese character is 3 bytes). */
const MAX_ANSWERS = 512 * 1024;
/** Answers sent again because the first answer was lost are one response. */
const once = replays<void>();

/** POST /api/forms/<slug> (JSON, ≤ 512 KB): slug shape, size and the limit are checked before the body is read. */
export function formRequest(c: Ctx, request: Request, slug: string): Promise<Response> {
  return respond(async () => {
    if (!SLUG.test(slug)) throw new HttpError("We couldn’t find that form.", 404);
    checkSize(request, MAX_ANSWERS);
    // Counted per form, not per address: an old slug that still reaches the form shares its count.
    const key = request.headers.get("idempotency-key");
    const count = () => { if (!limit(clientIp(request.headers), formBySlug(c.db, slug)?.row.id ?? `unknown ${slug}`)) throw new HttpError("We’ve had several answers from your connection in the last few minutes, so we didn’t save this one. Please wait a few minutes and send it again.", 429); };
    // One already stored and sent again is answered, never counted; the same key with other answers is counted below.
    const again = once.has(key, [slug]);
    if (!again) count();
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      throw bad("answers");
    }
    // The answer and its confirmation are one transaction: the request answers before the mail is sent.
    once(key, [slug], input, () => tx(c.db, () => {
      if (again) count();
      const confirmation = submitResponse(c, slug, input);
      if (confirmation) confirmSubmitter(c.db, { kind: "confirmation.form", ...confirmationEmail(confirmation) }, `[forms] ${slug} answer`);
    }));
  });
}

/**
 * Stored answers as label/value rows in question order (choice values shown by their labels), then any keys from older
 * versions (`removed`: the questions since taken off, for their choices' labels). `version` is the form's when it was answered: a choice since removed names only the answers given before it went.
 */
export function responseEntries(questions: Question[], answers: Answers, version: number, removed: Question[] = []): AnswerEntry[] {
  const known = new Set(questions.map((q) => q.key));
  const label = (q: Question, v: string) => [...choicesOf(q), ...(q.retired ?? []).filter((r) => r.until === undefined || version < r.until)].find((c) => c.value === v)?.label ?? v;
  const read = (q: Question, v: string | string[]) => (Array.isArray(v) ? v.map((x) => label(q, x)) : label(q, v));
  return [
    ...questions.filter((q) => answers[q.key] !== undefined).map((q) => ({ key: q.key, label: q.label, value: read(q, answers[q.key]!) })),
    ...Object.entries(answers).filter(([k]) => !known.has(k)).map(([key, value]) => {
      const was = removed.find((q) => q.key === key);
      return { key, label: key, value: was ? read(was, value) : value };
    }),
  ];
}

/** A page of answers: how many match, and where the next page starts (null at the end). */
export type FormAnswers = { total: number; matches: number; offset: number; next: number | null; items: (AdminFormResponse & { cut?: true })[] };
/** One page's size in characters, and what a long answer is cut to when a single response is larger than that. */
const ANSWERS_SIZE = 40_000;
const ANSWER_CUT = 300;

/**
 * Every answer one form has, newest first, a page at a time: `query` keeps the responses whose answers hold every word,
 * searched over all of them before the page is taken. A page ends early rather than grow past ANSWERS_SIZE, so `next`,
 * never offset + limit, is where to read on. Deleted or old questions' answers show under their key, as on the page.
 */
export function adminFormAnswers({ db, actor }: Ctx, input: unknown): FormAnswers {
  requireAdmin(db, actor);
  if (!isObject(input)) throw bad("form");
  const form = db.prepare("select questions, removed_questions from custom_forms where id = ?").get(str(input.id, "form", 8)) as Pick<Row, "questions" | "removed_questions"> | undefined;
  if (!form) throw new AccessError("That form wasn’t found.", 404);
  const questions = JSON.parse(form.questions) as Question[];
  const gone = JSON.parse(form.removed_questions) as Question[];
  const terms = input.query === undefined || input.query === null ? [] : str(input.query, "query", 120).toLowerCase().split(/\s+/).filter(Boolean);
  const offset = Number.isInteger(input.offset) ? Math.max(input.offset as number, 0) : 0;
  const limit = Number.isInteger(input.limit) ? Math.min(Math.max(input.limit as number, 1), 50) : 25;
  const all = (db.prepare("select id, form_version, answers, created_at from custom_form_responses where form_id = ? order by created_at desc, rowid desc")
    .all(input.id as string) as { id: string; form_version: number; answers: string; created_at: string }[])
    .map((r): AdminFormResponse => ({ id: r.id, created_at: r.created_at, entries: responseEntries(questions, JSON.parse(r.answers) as Answers, r.form_version, gone) }));
  const found = terms.length === 0 ? all : all.filter((r) => {
    const said = r.entries.flatMap((e) => e.value).join("\n").toLowerCase();
    return terms.every((t) => said.includes(t));
  });
  const items: FormAnswers["items"] = [];
  let size = 0;
  for (const r of found.slice(offset, offset + limit)) {
    const length = JSON.stringify(r).length;
    if (items.length > 0 && size + length > ANSWERS_SIZE) break;
    items.push(length <= ANSWERS_SIZE ? r : { ...r, cut: true, entries: r.entries.map((e) => (typeof e.value === "string" && e.value.length > ANSWER_CUT ? { ...e, value: `${e.value.slice(0, ANSWER_CUT)}…` } : e)) });
    size += length;
  }
  const next = offset + items.length;
  return { total: all.length, matches: found.length, offset, next: items.length > 0 && next < found.length ? next : null, items };
}

// ponytail: the newest 100 per form in the card; CSV (CRM-130) exports every answer.
const SHOWN = 100;

/** Every form with its definition, answer count, newest date and newest answers, by name (CRM-094, CRM-099, CRM-135). */
export function adminFormResponses({ db, actor }: Ctx): AdminForm[] {
  requireAdmin(db, actor);
  const forms = db.prepare(`select f.id, f.name, f.slug, f.open, f.closed_message, f.intro, f.thanks, f.one_per_email, f.version, f.questions, f.removed_questions,
      f.opens_at, f.closes_at, f.max_responses, f.confirm,
      (select count(*) from custom_form_responses r where r.form_id = f.id) as total,
      (select max(r.created_at) from custom_form_responses r where r.form_id = f.id) as newest_at
    from custom_forms f order by f.name collate nocase`).all() as (Row & { total: number; newest_at: string | null })[];
  const recent = db.prepare(`select id, form_version, answers, created_at from custom_form_responses where form_id = ? order by created_at desc, rowid desc limit ${SHOWN}`);
  return forms.map((f) => {
    const questions = JSON.parse(f.questions) as Question[];
    const gone = JSON.parse(f.removed_questions) as Question[];
    const responses = (recent.all(f.id) as { id: string; form_version: number; answers: string; created_at: string }[])
      .map((r) => ({ id: r.id, created_at: r.created_at, entries: responseEntries(questions, JSON.parse(r.answers) as Answers, r.form_version, gone) }));
    return {
      id: f.id, name: f.name, slug: f.slug, open: f.open === 1, closed_message: f.closed_message,
      state: availability(f, () => Number(f.total)).state,
      opens_at: f.opens_at, closes_at: f.closes_at, max_responses: f.max_responses, confirm: f.confirm === 1,
      intro: f.intro, thanks: f.thanks, one_per_email: f.one_per_email === 1, version: f.version, questions,
      total: Number(f.total), newest_at: f.newest_at, responses,
    };
  });
}

const SCHEDULE_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.\d{1,9})?\s?(Z|[+-]\d{2}:?\d{2})?)?$/i;
/**
 * A schedule time: blank/null is none; anything else must be a real date, stored as ISO UTC. One that names its zone
 * ("…Z", "…-05:00") is that instant; one without is New York's clock, where the club is, never the server's, and a day
 * alone is its midnight there. Eve's cards read it here too, so they show the time that is stored.
 */
export function scheduleTime(value: unknown, what: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  const [, day, time = "00:00", zone] = (typeof value === "string" && SCHEDULE_TIME.exec(value.trim())) || [];
  // Read as a wall clock first, whatever the zone: it refuses a day or an hour that doesn't exist.
  const local = day ? wallToIso(`${day}T${time}`, zone ? "UTC" : "America/New_York") : null;
  const date = new Date(local && zone ? `${day}T${time}${zone.toUpperCase().replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")}` : local ?? NaN);
  if (Number.isNaN(date.getTime())) throw new AccessError(`The ${what} isn’t a date we can read.`, 400);
  return date.toISOString();
}

/** Mint an unused 8-character [a-z0-9] form id (CRM-117). */
function newFormId(db: DB): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const id = [...bytes].map((b) => ID_CHARS[b % ID_CHARS.length]!).join("");
    if (!db.prepare("select 1 from custom_forms where id = ?").get(id)) return id;
  }
  throw new AccessError("We couldn’t mint a form id. Please try again.", 400);
}

/** The answer limit: blank/null is none; anything else a whole number from 1 to 100,000. */
function answerLimit(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (!(Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 100000)) {
    throw new AccessError("The answer limit must be a whole number from 1 to 100,000, or blank for no limit.", 400);
  }
  return value as number;
}

/** What a new form has in every field its maker leaves out. */
const NEW_FORM = { intro: "", thanks: "", closed_message: "", open: 1, one_per_email: 0, opens_at: null, closes_at: null, max_responses: null, confirm: 0 };

/**
 * Create a custom form, or change one, through saveForm / checkQuestions (CRM-104 light, CRM-117 create).
 * Create (no id): a new id at version 1; a field left out takes its default (NEW_FORM).
 * Change (an id): a patch. Only the fields sent change and every other one stays as stored, so a caller that sends
 * less can never reset what it didn't mention. It says which version it was made on (`expected_version`): if the
 * stored form has moved on, nothing is written and the answer is 409 (FORM_CHANGED). Each change bumps the version;
 * a slug change keeps the previous name as an old slug (301).
 * No drafts or restore — publish is this write. Hold/delete-for-good stay out (no columns).
 */
/** The names a form can't take, as the table's own CHECK lists them (0005). */
const RESERVED_SLUGS = new Set(["about", "admin", "api", "apply", "assets", "contact", "crm", "directory", "editing", "events", "fellowship", "forms", "f",
  "index", "join", "login", "members", "message-sent", "new", "partnerships", "partnership", "privacy", "review", "robots", "sitemap",
  "subscribed", "terms", "thanks", "thank-you", "newsletter", "spotlight", "membership", "internal", "static", "404", "media", "beacon", "places"]);

export function saveAdminForm({ db, actor }: Ctx, input: unknown): SavedForm {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("form");
  const existingId = input.id === undefined || input.id === null || input.id === "" ? null : str(input.id, "form", 8);
  if (existingId !== null && existingId.length !== 8) throw bad("form");
  const sent = (field: string) => input[field] !== undefined;

  // One transaction: the version that is compared is the version that is replaced.
  return tx(db, () => {
    const stored = existingId ? db.prepare("select * from custom_forms where id = ?").get(existingId) as Row | undefined : undefined;
    if (existingId && !stored) throw goneForm();
    if (stored) {
      if (!Number.isInteger(input.expected_version)) throw new AccessError(VERSION_NEEDED, 400);
      if (input.expected_version !== stored.version) throw new AccessError(FORM_CHANGED, 409);
    }
    const from = stored ?? NEW_FORM;
    const text = (field: "intro" | "thanks" | "closed_message", what: string, max: number) => (sent(field) ? str(input[field], what, max) : from[field]);
    const flag = (field: "open" | "one_per_email" | "confirm", what: string) => {
      if (!sent(field)) return from[field] === 1;
      if (typeof input[field] !== "boolean") throw bad(what);
      return input[field];
    };

    const name = stored && !sent("name") ? stored.name : str(input.name, "name", NAME_MAX).trim();
    if (!name) throw bad("name");
    const slug = stored && !sent("slug") ? stored.slug : str(input.slug, "slug", 40).trim();
    if ((!stored || sent("slug")) && (!SLUG_SHAPE.test(slug) || slug.includes("--"))) {
      throw new AccessError("Slug: use lowercase letters, numbers and single hyphens (1–40 characters).", 400);
    }
    if (slug !== stored?.slug && RESERVED_SLUGS.has(slug)) throw new AccessError(`The site keeps “${slug}” for its own pages. Choose another slug.`, 400);
    const intro = text("intro", "intro", INTRO_MAX);
    const thanks = text("thanks", "thanks", THANKS_MAX);
    const closed_message = text("closed_message", "closed message", CLOSED_MESSAGE_MAX);
    const open = flag("open", "open");
    const one_per_email = flag("one_per_email", "one answer per email");
    const confirm = flag("confirm", "confirmation");
    const opens_at = sent("opens_at") ? scheduleTime(input.opens_at, "opening time") : from.opens_at;
    const closes_at = sent("closes_at") ? scheduleTime(input.closes_at, "closing time") : from.closes_at;
    if (opens_at && closes_at && closes_at <= opens_at) throw new AccessError("The closing time must come after the opening time.", 400);
    const max_responses = sent("max_responses") ? answerLimit(input.max_responses) : from.max_responses;
    if (!stored && !("questions" in input)) throw bad("questions");
    const questions = stored && !sent("questions") ? JSON.parse(stored.questions) as unknown : input.questions;

    const id = stored?.id ?? newFormId(db);
    let old_slugs: string[] = [];
    if (stored) {
      const previous = (db.prepare("select slug from custom_form_old_slugs where form_id = ?").all(id) as { slug: string }[]).map((r) => r.slug);
      old_slugs = previous.filter((s) => s !== slug);
      // Her old name keeps redirecting here, unless it is already another form's old name: one owner per name (OPS-419).
      const owned = db.prepare("select 1 from custom_form_old_slugs where slug = ? and form_id <> ?").get(stored.slug, id);
      if (stored.slug !== slug && !owned) old_slugs.push(stored.slug);
    }

    try {
      saveForm(db, { id, slug, name, intro, thanks, closed_message, questions, version: stored ? stored.version + 1 : 1, open, one_per_email, old_slugs,
        opens_at, closes_at, max_responses, confirm });
    } catch (error) {
      const message = (error as Error | null)?.message ?? "";
      if (/UNIQUE constraint/.test(message)) throw new AccessError("That slug is already taken.", 400);
      if (/CHECK constraint/.test(message)) throw new AccessError("Some form details aren’t valid. Check the name, slug and lengths.", 400);
      // checkQuestions throws a clear sentence; surface it to the admin.
      if (message && !/^SQLITE/i.test(message)) throw new AccessError(message, 400);
      throw error;
    }
    if (!stored) logAudit(db, { actor: me.id, kind: "form.created", subject: { type: "form", id }, detail: { name, open } });
    else if ((stored.open === 1) !== open) logAudit(db, { actor: me.id, kind: open ? "form.opened" : "form.closed", subject: { type: "form", id }, detail: { name } });
    return { id };
  });
}

/** Deleted since the page was read: by another admin, or in another tab. */
const goneForm = () => new AccessError("We couldn’t find that form. It may have been removed; reload the page.", 404);

/**
 * Open or close a custom form (CRM-100). Closing keeps /f/<slug> reachable with closed_message (openForm).
 * Opening with no message keeps the last closed_message; a provided message (≤ 1,000 chars) is stored either way.
 * A message with no `open` saves the words alone, as sent: the switch stays where it is, whoever moved it last.
 * It bumps the version like every other write to the form, so a change made on the form as it was before the switch
 * is told so (saveAdminForm's 409) instead of flipping it back.
 */
export function setFormOpen({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("form");
  const id = str(input.id, "form", 8);
  if (id.length !== 8) throw bad("form");
  const wordsOnly = input.open === undefined && input.message !== undefined;
  if (!wordsOnly && input.open !== true && input.open !== false) throw bad("open");
  const row = db.prepare("select name, open, closed_message from custom_forms where id = ?").get(id) as { name: string; open: number; closed_message: string } | undefined;
  if (!row) throw goneForm();
  const open = wordsOnly ? row.open === 1 : input.open === true;
  let message = row.closed_message;
  if (input.message !== undefined) {
    const next = str(input.message, "message", CLOSED_MESSAGE_MAX).trim();
    // Empty on open keeps the last message (CRM-100); empty on close clears to the public default.
    if (next || !open || wordsOnly) message = next;
  }
  // Activity records the switch, in the same transaction, only when it moved.
  tx(db, () => {
    db.prepare(`update custom_forms set open = ?, closed_message = ?, version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ?`)
      .run(open ? 1 : 0, message, id);
    if ((row.open === 1) !== open) logAudit(db, { actor: me.id, kind: open ? "form.opened" : "form.closed", subject: { type: "form", id }, detail: { name: row.name } });
  });
}

/**
 * Delete a custom form for good, with every answer it has: the table refuses to drop a form that still has answers
 * (no cascade), so they go first, by name, in the same transaction. Its old names go with it (cascade).
 */
export function deleteAdminForm({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("form");
  const id = str(input.id, "form", 8);
  if (id.length !== 8) throw bad("form");
  tx(db, () => {
    const answers = Number(db.prepare("delete from custom_form_responses where form_id = ?").run(id).changes);
    const gone = db.prepare("delete from custom_forms where id = ? returning name").get(id) as { name: string } | undefined;
    if (!gone) throw goneForm();
    logAudit(db, { actor: me.id, kind: "form.deleted", subject: { type: "form", id }, detail: { name: gone.name, answers } });
  });
}

/** One answer cell for CSV: choice labels joined, else the string (CRM-130). */
const csvCell = (value: string | string[]) => (Array.isArray(value) ? value.join(", ") : value);

/**
 * Every answer for one form as CSV (CRM-130): BOM, CRLF, quoted cells, formula guard. Header = Received (UTC) +
 * question labels (a duplicate wording gets ` (key)`), then a column for each question since removed, under its key
 * ("Removed question (diet)"), as the remove dialog promises. Filename `<slug>-responses-<YYYY-MM-DD>.csv`.
 */
export function formResponsesCsv({ db, actor }: Ctx, input: unknown): CsvExport {
  requireAdmin(db, actor);
  if (!isObject(input)) throw bad("form");
  const id = str(input.id, "form", 8);
  if (id.length !== 8) throw bad("form");
  const form = db.prepare("select slug, questions, removed_questions from custom_forms where id = ?").get(id) as Pick<Row, "slug" | "questions" | "removed_questions"> | undefined;
  if (!form) throw goneForm();
  const questions = JSON.parse(form.questions) as Question[];
  const gone = JSON.parse(form.removed_questions) as Question[];
  const seen = new Map<string, number>();
  for (const q of questions) seen.set(q.label, (seen.get(q.label) ?? 0) + 1);
  const used = new Map<string, number>();
  const headers = ["Received (UTC)", ...questions.map((q) => {
    const n = seen.get(q.label)!;
    if (n === 1) return q.label;
    const i = (used.get(q.label) ?? 0) + 1;
    used.set(q.label, i);
    return `${q.label} (${q.key})`;
  })];
  const responses = (db.prepare("select form_version, answers, created_at from custom_form_responses where form_id = ? order by created_at asc, rowid asc")
    .all(id) as { form_version: number; answers: string; created_at: string }[]).map((r) => ({ created_at: r.created_at, version: r.form_version, answers: JSON.parse(r.answers) as Answers }));
  const removed = [...new Set(responses.flatMap((r) => Object.keys(r.answers)))].filter((key) => !questions.some((q) => q.key === key));
  headers.push(...removed.map((key) => `Removed question (${key})`));
  const rows = responses
    .map(({ created_at, version, answers }) => {
      return [created_at, ...questions.map((q) => {
        const v = answers[q.key];
        if (v === undefined) return "";
        // Choice values → labels (same as the card), so the sheet matches what an admin sees.
        const entries = responseEntries([q], { [q.key]: v }, version);
        return csvCell(entries[0]!.value);
      }), ...removed.map((key) => (answers[key] === undefined ? "" : csvCell(responseEntries([], { [key]: answers[key] }, version, gone)[0]!.value)))];
    });
  const day = new Date().toISOString().slice(0, 10);
  return { filename: `${form.slug}-responses-${day}.csv`, csv: toCsv(headers, rows) };
}
