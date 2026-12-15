// The builder's inspector: the chosen step's settings (the trigger's event; an email's subject, words, tags and a test
// send; a wait's length; a condition's question), where each of its ways out goes ("Then go to", the keyboard's way to
// join steps), and Delete step. Edits go back to the editor as patches; the lists come from graph.ts.
import * as React from "react";
import { Button, Field, FormAlert, Icon, Input, Select, Textarea } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import {
  CONDITION_FIELDS, LIMITS, MERGE_TAGS, NODE_LABELS, PORT_LABELS, TRIGGERS, WAIT_UNITS, isConditionField, isTriggerKind, isWaitUnit, nextOf, portsOf,
  type ConditionNode, type EmailNode, type Graph, type GraphNode, type MergeTag, type Port, type TriggerNode, type WaitNode,
} from "./graph";
import { KIND_ICON, targetsFor, type Choice } from "./edit";
import { useSendTestEmail } from "./queries";

const meta = "text-[13px]/[1.5] text-app-muted";
const label = "text-sm font-medium text-ink";

type Change<N extends GraphNode> = (patch: Partial<N["config"]>, field: string) => void;

function TriggerFields({ node, onChange }: { node: TriggerNode; onChange: Change<TriggerNode> }) {
  const id = `step-${node.id}-trigger`;
  return (
    <Field id={id} label="Starts when" hint={TRIGGERS[node.config.trigger].about}>
      <Select value={node.config.trigger} onValueChange={(v) => { if (isTriggerKind(v)) onChange({ trigger: v }, "trigger"); }}>
        {Object.entries(TRIGGERS).map(([value, t]) => <option key={value} value={value}>{t.label}</option>)}
      </Select>
    </Field>
  );
}

function EmailFields({ node, onChange }: { node: EmailNode; onChange: Change<EmailNode> }) {
  const subject = React.useRef<HTMLInputElement>(null);
  const body = React.useRef<HTMLTextAreaElement>(null);
  const last = React.useRef<"subject" | "body">("body");
  const cursor = React.useRef<{ field: "subject" | "body"; at: number } | null>(null);
  const test = useSendTestEmail();
  const id = (f: string) => `step-${node.id}-${f}`;
  const { subject: s, body: b } = node.config;
  // After a tag goes in, the caret sits just after it in the field it went into.
  React.useLayoutEffect(() => {
    const c = cursor.current;
    if (!c) return;
    cursor.current = null;
    const el = c.field === "subject" ? subject.current : body.current;
    el?.focus();
    el?.setSelectionRange(c.at, c.at);
  }, [s, b]);
  const insert = (tag: MergeTag) => {
    const field = last.current;
    const el = field === "subject" ? subject.current : body.current;
    const value = field === "subject" ? s : b;
    const max = field === "subject" ? LIMITS.subject : LIMITS.body;
    const text = `{{${tag}}}`;
    if (value.length + text.length > max) return;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    cursor.current = { field, at: start + text.length };
    onChange({ [field]: value.slice(0, start) + text + value.slice(end) }, `${field}:tag`);
  };
  return (
    <>
      <Field id={id("subject")} label="Subject" count={s.length} max={LIMITS.subject}>
        <Input ref={subject} value={s} maxLength={LIMITS.subject}
          onFocus={() => { last.current = "subject"; }} onChange={(e) => onChange({ subject: e.currentTarget.value }, "subject")} />
      </Field>
      <Field id={id("body")} label="Words" count={b.length} max={LIMITS.body}
        hint="A line written “Label: https://…” becomes a button only when it links to the club’s own site (as the account, events and directory tags do); any other address shows as a plain link.">
        <Textarea ref={body} value={b} maxLength={LIMITS.body} rows={8}
          onFocus={() => { last.current = "body"; }} onChange={(e) => onChange({ body: e.currentTarget.value }, "body")} />
      </Field>
      <div role="group" aria-labelledby={id("tags")} className="flex flex-col gap-2">
        <p id={id("tags")} className={label}>Fill in for each member</p>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(MERGE_TAGS) as MergeTag[]).map((tag) => (
            <Button key={tag} variant="outline" size="compact" onClick={() => insert(tag)}
              aria-label={`Insert ${MERGE_TAGS[tag].toLowerCase()}`} title={`{{${tag}}}`}>
              <Icon name="plus" className="size-3.5" />{MERGE_TAGS[tag]}
            </Button>
          ))}
        </div>
        <p className={meta}>Goes in where the cursor was, in the subject or the words.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <div>
          <Button variant="outline" size="compact" busy={test.isPending} busyLabel="Sending…" done={test.isSuccess} disabled={!test.isPending && (!s.trim() || !b.trim())}
            onClick={() => test.mutate({ subject: s, body: b })}>
            {!test.isSuccess && <Icon name="send" className="size-4" />}Send me a test
          </Button>
        </div>
        {test.isError ? <FormAlert>{errorMessage(test.error)}</FormAlert>
          : test.isSuccess ? <p role="status" className={meta}>Sent to your own address, with your details in the tags.</p>
          : <p className={meta}>{!s.trim() || !b.trim() ? "Write a subject and words to send a test." : "Sends this email as written, saved or not, to you."}</p>}
      </div>
    </>
  );
}

const unitWord = (u: string) => u.charAt(0).toUpperCase() + u.slice(1);

function WaitFields({ node, onChange }: { node: WaitNode; onChange: Change<WaitNode> }) {
  const id = (f: string) => `step-${node.id}-${f}`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-2">
        <Field id={id("amount")} label="Wait for">
          <Input type="number" inputMode="numeric" min={1} step={1} value={Number.isFinite(node.config.amount) ? node.config.amount : ""}
            aria-describedby={id("wait-hint")}
            onChange={(e) => onChange({ amount: Math.round(Number(e.currentTarget.value)) || 0 }, "amount")} />
        </Field>
        <Field id={id("unit")} label="Unit">
          <Select value={node.config.unit} onValueChange={(v) => { if (isWaitUnit(v)) onChange({ unit: v }, "unit"); }}>
            {Object.keys(WAIT_UNITS).map((u) => <option key={u} value={u}>{unitWord(u)}</option>)}
          </Select>
        </Field>
      </div>
      <p id={id("wait-hint")} className="twc-hint">Between 1 minute and 90 days. The run holds here, then moves on.</p>
    </div>
  );
}

function ConditionFields({ node, neighborhoods, onChange }: { node: ConditionNode; neighborhoods: readonly Choice[] | null; onChange: Change<ConditionNode> }) {
  const id = (f: string) => `step-${node.id}-${f}`;
  const wants = CONDITION_FIELDS[node.config.field].value;
  return (
    <>
      <Field id={id("field")} label="Ask whether" hint="Members it’s true for go the Yes way; everyone else goes the No way.">
        <Select value={node.config.field} onValueChange={(v) => { if (isConditionField(v)) onChange({ field: v, value: "" }, "field"); }}>
          {Object.entries(CONDITION_FIELDS).map(([value, f]) => <option key={value} value={value}>{f.label}</option>)}
        </Select>
      </Field>
      {wants === "number" && (
        <Field id={id("days")} label="Days">
          <Input type="number" inputMode="numeric" min={1} max={9999} step={1} value={node.config.value}
            onChange={(e) => onChange({ value: e.currentTarget.value.replace(/\D/g, "").slice(0, 4) }, "value")} />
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

/** "Then go to" for each way out: the steps an arrow there would be accepted for, or nothing (the run ends). */
function WaysOut({ node, graph, nameOf, onJoin }: { node: GraphNode; graph: Graph; nameOf: (n: GraphNode) => string; onJoin: (port: Port, to: string) => void }) {
  return (
    <div role="group" aria-label="Where it goes next" className="flex flex-col gap-3 border-t border-air-line pt-4">
      {portsOf(node.kind).map((port) => {
        const id = `step-${node.id}-goto-${port}`;
        const text = node.kind === "condition" ? `${PORT_LABELS[port]}: then go to` : "Then go to";
        return (
          <Field key={port} id={id} label={text}>
            <Select value={nextOf(graph, node.id, port) ?? ""} onValueChange={(to) => onJoin(port, to)}>
              <option value="">Nothing: the run ends here</option>
              {targetsFor(graph, node.id, port).map((n) => <option key={n.id} value={n.id}>{nameOf(n)}</option>)}
            </Select>
          </Field>
        );
      })}
    </div>
  );
}

export type InspectorProps = {
  node: GraphNode | undefined;
  graph: Graph;
  /** The neighborhoods a condition can name; null when they couldn't load. */
  neighborhoods: readonly Choice[] | null;
  nameOf: (n: GraphNode) => string;
  onChange: (id: string, patch: Partial<GraphNode["config"]>, field: string) => void;
  onJoin: (from: string, port: Port, to: string) => void;
  onDelete: (id: string) => void;
  /** Touch: the panel sits below the canvas, so it offers a way back up to the card. */
  onBack?: (id: string) => void;
};

/** The chosen step's settings, or a line saying how to choose one. */
export function Inspector({ node, graph, neighborhoods, nameOf, onChange, onJoin, onDelete, onBack }: InspectorProps) {
  if (!node) {
    return (
      <section aria-label="Step settings" className="aut-inspector">
        <p className="font-display text-[22px]/[1.2] text-ink">Step settings</p>
        <p className={meta}>{onBack ? "Tap a card on the canvas to" : "Choose a card on the canvas (or Tab to it) to"} change what it does and where it goes next.</p>
      </section>
    );
  }
  const change = (patch: Partial<GraphNode["config"]>, field: string) => onChange(node.id, patch, field);
  return (
    <section aria-labelledby={`step-${node.id}-title`} className="aut-inspector">
      <div className="flex items-center gap-2">
        <Icon name={KIND_ICON[node.kind]} className="size-4.5" />
        <h2 id={`step-${node.id}-title`} tabIndex={-1} className="font-display text-[22px]/[1.2] text-ink outline-none">{NODE_LABELS[node.kind]}</h2>
      </div>
      {node.kind === "trigger" && <TriggerFields node={node} onChange={change} />}
      {node.kind === "email" && <EmailFields node={node} onChange={change} />}
      {node.kind === "wait" && <WaitFields node={node} onChange={change} />}
      {node.kind === "condition" && <ConditionFields node={node} neighborhoods={neighborhoods} onChange={change} />}
      <WaysOut node={node} graph={graph} nameOf={nameOf} onJoin={(port, to) => onJoin(node.id, port, to)} />
      {node.kind === "trigger"
        ? <p className={meta}>Every automation starts with its trigger, so it can’t be removed.</p>
        : (
          <div>
            <Button variant="outline" size="compact" onClick={() => onDelete(node.id)}>
              <Icon name="trash" className="size-4" />Delete step
            </Button>
          </div>
        )}
      {onBack && (
        <Button variant="outline" size="compact" className="self-start" onClick={() => onBack(node.id)}>
          <Icon name="arrow-up" className="size-4" />Back to the canvas
        </Button>
      )}
    </section>
  );
}
