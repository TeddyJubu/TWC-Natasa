// One step's settings, for the Steps view's dialog (StepDialog.tsx) and the map's inspector (Inspector.tsx) alike: how it
// starts, an email's subject and words with her name and the site's pages put in by a button, how long a wait is, and the
// question asked. Edits go back as patches; the lists come from graph.ts.
import * as React from "react";
import { Button, ChoiceButton, Choices, Field, FormAlert, Icon, Input, Select, Textarea } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import {
  CONDITION_FIELDS, LIMITS, MERGE_TAGS, TRIGGERS, WAIT_UNITS, isConditionField, isTriggerKind, isWaitUnit,
  type ConditionNode, type EmailNode, type GraphNode, type MergeTag, type ReplyNode, type TriggerKind, type TriggerNode, type WaitConfig, type WaitNode, type WaitReplyNode, type WaitUnit,
} from "./graph";
import { ART_KEYS, ART_LABELS, isArtKey } from "./art";
import type { Choice } from "./edit";
import { useSendTestEmail } from "./queries";

const meta = "text-[13px]/[1.5] text-app-muted";
const label = "text-sm font-medium text-ink";

type Change<N extends GraphNode> = (patch: Partial<N["config"]>, field: string) => void;

function TriggerFields({ node, onChange }: { node: TriggerNode; onChange: Change<TriggerNode> }) {
  return (
    <Choices name={`step-${node.id}-trigger`} type="radio" look="rows" legend="Start when" value={[node.config.trigger]}
      options={Object.entries(TRIGGERS).map(([value, t]) => ({ value, label: t.label, description: t.about }))}
      onValueChange={([v]) => { if (isTriggerKind(v)) onChange({ trigger: v }, "trigger"); }} />
  );
}

/** Her name goes in where the cursor is; a page of the site goes in as a line of its own, which the email draws as a button. */
const NAMES = ["first_name", "name"] as const satisfies readonly MergeTag[];
const PAGES: readonly { tag: MergeTag; name: string; line: string }[] = [
  { tag: "account_link", name: "Her account", line: "Open my account" },
  { tag: "events_link", name: "The events page", line: "See what’s coming up" },
  { tag: "directory_link", name: "The directory", line: "Browse the directory" },
];

function EmailFields({ node, onChange }: { node: EmailNode; onChange: Change<EmailNode> }) {
  const subject = React.useRef<HTMLInputElement>(null);
  const body = React.useRef<HTMLTextAreaElement>(null);
  /** The field written in last; null until one is, and then a tag goes to the end of the words. */
  const last = React.useRef<"subject" | "body" | null>(null);
  const cursor = React.useRef<{ field: "subject" | "body"; at: number } | null>(null);
  const test = useSendTestEmail();
  const id = (f: string) => `step-${node.id}-${f}`;
  const { subject: s, body: b } = node.config;
  // After something goes in, the caret sits just after it in the field it went into.
  React.useLayoutEffect(() => {
    const c = cursor.current;
    if (!c) return;
    cursor.current = null;
    const el = c.field === "subject" ? subject.current : body.current;
    el?.focus();
    el?.setSelectionRange(c.at, c.at);
  }, [s, b]);
  const putIn = (field: "subject" | "body", text: string, start: number, end: number) => {
    const value = field === "subject" ? s : b;
    const next = value.slice(0, start) + text + value.slice(end);
    if (next.length > (field === "subject" ? LIMITS.subject : LIMITS.body)) return;
    cursor.current = { field, at: start + text.length };
    onChange({ [field]: next }, `${field}:tag`);
  };
  const insertName = (tag: MergeTag) => {
    const field = last.current ?? "body";
    const el = field === "subject" ? subject.current : body.current;
    const end = (field === "subject" ? s : b).length;
    putIn(field, `{{${tag}}}`, last.current ? el?.selectionStart ?? end : end, last.current ? el?.selectionEnd ?? end : end);
  };
  const insertPage = ({ tag, line }: (typeof PAGES)[number]) => {
    // After the line the cursor is in, between blank lines, so it never splits a sentence.
    const from = last.current === "body" ? body.current?.selectionStart ?? b.length : b.length;
    const eol = b.indexOf("\n", from);
    const at = eol < 0 ? b.length : eol;
    const before = b.slice(0, at);
    const lead = !before.trim() || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    putIn("body", `${lead}${line}: {{${tag}}}${b.slice(at).trim() && !b.slice(at).startsWith("\n\n") ? "\n" : ""}`, at, at);
  };
  const ready = !!s.trim() && !!b.trim();
  return (
    <>
      <Field id={id("subject")} label="Subject" count={s.length} max={LIMITS.subject}>
        <Input ref={subject} value={s} maxLength={LIMITS.subject} placeholder="Welcome!"
          onFocus={() => { last.current = "subject"; }} onChange={(e) => onChange({ subject: e.currentTarget.value }, "subject")} />
      </Field>
      <Field id={id("body")} label="Words" count={b.length} max={LIMITS.body}>
        <Textarea ref={body} value={b} maxLength={LIMITS.body} rows={9} placeholder="Write it the way you’d say it to her."
          onFocus={() => { last.current = "body"; }} onChange={(e) => onChange({ body: e.currentTarget.value }, "body")} />
      </Field>
      <Field id={id("art")} label="Picture under the headline" hint="Optional. The club’s own welcome emails already have theirs.">
        <Select value={node.config.art ?? ""} onValueChange={(v) => onChange({ art: isArtKey(v) ? v : undefined }, "art")}>
          <option value="">No picture</option>
          {ART_KEYS.map((k) => <option key={k} value={k}>{ART_LABELS[k]}</option>)}
        </Select>
      </Field>
      <div role="group" aria-labelledby={id("tags")} className="flex flex-col gap-2">
        <p id={id("tags")} className={label}>Put in her name</p>
        <div className="flex flex-wrap gap-1.5">
          {NAMES.map((tag) => (
            <Button key={tag} variant="outline" size="compact" onClick={() => insertName(tag)} aria-label={`Insert ${MERGE_TAGS[tag].toLowerCase()}`}>
              <Icon name="plus" className="size-3.5" />{MERGE_TAGS[tag]}
            </Button>
          ))}
        </div>
        <p className={meta}>It looks like {"{{first_name}}"} while you write. Each member sees her own name.</p>
      </div>
      <div role="group" aria-labelledby={id("pages")} className="flex flex-col gap-2">
        <p id={id("pages")} className={label}>Add a button that opens</p>
        <div className="flex flex-wrap gap-1.5">
          {PAGES.map((p) => (
            <Button key={p.tag} variant="outline" size="compact" onClick={() => insertPage(p)} aria-label={`Add a button that opens ${p.name.toLowerCase()}`}>
              <Icon name="plus" className="size-3.5" />{p.name}
            </Button>
          ))}
        </div>
        <p className={meta}>The first one in an email is a button; any others are links.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <div>
          <Button variant="outline" size="compact" busy={test.isPending} busyLabel="Sending…" done={test.isSuccess} disabled={!test.isPending && !ready}
            onClick={() => test.mutate({ subject: s, body: b, art: node.config.art })}>
            {!test.isSuccess && <Icon name="send" className="size-4" />}Send me a test
          </Button>
        </div>
        {test.isError ? <FormAlert>{errorMessage(test.error)}</FormAlert>
          : test.isSuccess ? <p role="status" className={meta}>Sent to your own address, with your details in the tags.</p>
          : <p className={meta}>{ready ? "Only you get it." : "Write a subject and words first. Then you can send it to yourself."}</p>}
      </div>
    </>
  );
}

const unitWord = (u: string) => u.charAt(0).toUpperCase() + u.slice(1);
const WAITS: readonly { name: string; amount: number; unit: WaitUnit }[] = [
  { name: "1 hour", amount: 1, unit: "hours" }, { name: "1 day", amount: 1, unit: "days" }, { name: "3 days", amount: 3, unit: "days" },
  { name: "1 week", amount: 7, unit: "days" }, { name: "2 weeks", amount: 14, unit: "days" }, { name: "30 days", amount: 30, unit: "days" },
];

function WaitLength({ id, config, onChange }: { id: (f: string) => string; config: WaitConfig; onChange: (patch: Partial<WaitConfig>, field: string) => void }) {
  const { amount, unit } = config;
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-labelledby={id("picks")} className="flex flex-col gap-2">
        <p id={id("picks")} className={label}>Pick one</p>
        <div className="flex flex-wrap gap-2">
          {WAITS.map((w) => (
            <ChoiceButton key={w.name} pressed={w.amount === amount && w.unit === unit} onClick={() => onChange({ amount: w.amount, unit: w.unit }, "pick")}>{w.name}</ChoiceButton>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className={label}>Or set your own</p>
        <div className="grid max-w-80 grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-2">
          <Field id={id("amount")} label="Wait for">
            <Input type="number" inputMode="numeric" min={1} step={1} value={Number.isFinite(amount) ? amount : ""}
              aria-describedby={id("wait-hint")}
              onChange={(e) => onChange({ amount: Math.round(Number(e.currentTarget.value)) || 0 }, "amount")} />
          </Field>
          <Field id={id("unit")} label="Unit">
            <Select value={unit} onValueChange={(v) => { if (isWaitUnit(v)) onChange({ unit: v }, "unit"); }}>
              {Object.keys(WAIT_UNITS).map((u) => <option key={u} value={u}>{unitWord(u)}</option>)}
            </Select>
          </Field>
        </div>
        <p id={id("wait-hint")} className="twc-hint">Anything from 1 minute to 90 days.</p>
      </div>
    </div>
  );
}

function WaitFields({ node, onChange }: { node: WaitNode; onChange: Change<WaitNode> }) {
  return <WaitLength id={(f) => `step-${node.id}-${f}`} config={node.config} onChange={onChange} />;
}

function WaitReplyFields({ node, onChange }: { node: WaitReplyNode; onChange: Change<WaitReplyNode> }) {
  return (
    <>
      <p className={meta}>It moves on as soon as they reply. If they don’t reply in time, it stops there.</p>
      <WaitLength id={(f) => `step-${node.id}-${f}`} config={node.config} onChange={onChange} />
    </>
  );
}

function ReplyFields({ node, onChange }: { node: ReplyNode; onChange: Change<ReplyNode> }) {
  const id = (f: string) => `step-${node.id}-${f}`;
  const { body } = node.config;
  return (
    <>
      <p className={meta}>It goes as a reply to their email, from the club’s address, keeping the conversation together. Subject: “Re: their subject”.</p>
      <Field id={id("body")} label="Words" count={body.length} max={LIMITS.body}>
        <Textarea value={body} maxLength={LIMITS.body} rows={9} placeholder="Write it the way you’d say it to them."
          onChange={(e) => onChange({ body: e.currentTarget.value }, "body")} />
      </Field>
    </>
  );
}

function ConditionFields({ node, neighborhoods, trigger, onChange }: { node: ConditionNode; neighborhoods: readonly Choice[] | null; trigger?: TriggerKind; onChange: Change<ConditionNode> }) {
  const id = (f: string) => `step-${node.id}-${f}`;
  const wants = CONDITION_FIELDS[node.config.field].value;
  const forEmail = trigger === "email.received";
  const fields = Object.entries(CONDITION_FIELDS).filter(([value]) => forEmail === (value === "sender_email"));
  return (
    <>
      <Choices name={id("field")} type="radio" look="rows" legend={forEmail ? "Ask about the email" : "Ask about her"} value={[node.config.field]}
        hint={forEmail ? "The site answers by itself, for each email, when it arrives." : "The site answers by itself, for each member, when she gets here."}
        options={fields.map(([value, f]) => ({ value, label: f.ask }))}
        onValueChange={([v]) => { if (isConditionField(v)) onChange({ field: v, value: "" }, "field"); }} />
      {wants === "number" && (
        <Field id={id("days")} label="Days" hint="Yes when she has been a member for this many days or more.">
          <Input type="number" inputMode="numeric" min={1} max={9999} step={1} value={node.config.value}
            onChange={(e) => onChange({ value: e.currentTarget.value.replace(/\D/g, "").slice(0, 4) }, "value")} />
        </Field>
      )}
      {wants === "text" && (
        <Field id={id("contains")} label="Their email address contains" hint="Yes when their address has these letters in it. Capitals don’t matter.">
          <Input value={node.config.value} maxLength={80} placeholder="teddy"
            onChange={(e) => onChange({ value: e.currentTarget.value }, "value")} />
        </Field>
      )}
      {wants === "neighborhood" && (
        neighborhoods === null
          ? <FormAlert>We couldn’t load the neighborhoods right now. Reload the page to choose one.</FormAlert>
          : (
            <Field id={id("hood")} label="Neighborhood">
              <Select value={node.config.value} onValueChange={(v) => onChange({ value: v }, "value")}>
                <option value="">Choose a neighborhood</option>
                {neighborhoods.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
              </Select>
            </Field>
          )
      )}
    </>
  );
}

/** The settings of one step, whatever its kind. `neighborhoods` is null when they couldn't load. */
export function StepFields({ node, neighborhoods, trigger, onChange }: {
  node: GraphNode; neighborhoods: readonly Choice[] | null; trigger?: TriggerKind; onChange: (patch: Partial<GraphNode["config"]>, field: string) => void;
}) {
  if (node.kind === "trigger") return <TriggerFields node={node} onChange={onChange} />;
  if (node.kind === "email") return <EmailFields node={node} onChange={onChange} />;
  if (node.kind === "reply") return <ReplyFields node={node} onChange={onChange} />;
  if (node.kind === "wait") return <WaitFields node={node} onChange={onChange} />;
  if (node.kind === "wait_reply") return <WaitReplyFields node={node} onChange={onChange} />;
  return <ConditionFields node={node} neighborhoods={neighborhoods} trigger={trigger} onChange={onChange} />;
}
