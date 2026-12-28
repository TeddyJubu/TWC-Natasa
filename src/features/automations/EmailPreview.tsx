// What a member will see, drawn as she writes it: the automation email's subject and words with the tags filled for a
// made-up member, read by the same rules as the mail that is sent (email-text.ts). The links are drawn, never followed.
import * as React from "react";
import { Field, Select } from "@/ui";
import { CONSTELLATIONS, type ConId } from "@/features/directory/constellations";
import { FACT, buttonOf, readText, type Line } from "@/features/notifications/email-text";
import type { ArtKey } from "./art";
import { useEmailLayout } from "./queries";
import { SAMPLE, previewEmail } from "./story";

/** The words, held back until she stops typing, so the server draws the mail once and not on every key. */
function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export function EmailPreview({ subject, body, art }: { subject: string; body: string; art?: ArtKey }) {
  const id = React.useId();
  const [hood, setHood] = React.useState<ConId | "">("");
  const [phone, setPhone] = React.useState(true);
  const email = useSettled(React.useMemo(() => ({ subject, body }), [subject, body]));
  // The mail as it is sent: the server draws it in the layout every automation email wears. Until that answers (or if it
  // can't), the plain sheet below stands in.
  const layout = useEmailLayout({ ...email, ...(art ? { art } : {}), ...(hood ? { hood } : {}) });
  const origin = typeof window === "undefined" ? "https://example.com" : window.location.origin;
  const mail = previewEmail({ subject, body }, origin);
  const { blocks } = readText(mail.text, origin);
  const button = buttonOf(blocks);
  const line = (l: Line, i: number) => {
    if (l.kind === "action") return <span key={i} className={l === button ? "aut-mail-btn" : "aut-mail-link"}>{l.label ?? l.url}</span>;
    const fact = FACT.exec(l.text.trim());
    return <span key={i} className="block">{fact ? <><strong>{fact[1]}:</strong> {fact[2]}</> : l.text}</span>;
  };
  return (
    <figure aria-label="What she’ll see" className="aut-mail">
      <figcaption className="twc-eyebrow">What she’ll see</figcaption>
      {layout.data?.html && (
        <div className="aut-mail-tools">
          <div className="aut-mail-pick">
            <Field id={`${id}-hood`} label="Reader lives in">
              <Select value={hood} onValueChange={(v) => setHood(CONSTELLATIONS.find((c) => c.id === v)?.id ?? "")}>
                <option value="">No single area</option>
                {CONSTELLATIONS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          </div>
          <div className="aut-mail-pick">
            <Field id={`${id}-width`} label="Seen on">
              <Select value={phone ? "phone" : "computer"} onValueChange={(v) => setPhone(v !== "computer")}>
                <option value="phone">A phone</option>
                <option value="computer">A computer</option>
              </Select>
            </Field>
          </div>
        </div>
      )}
      {layout.data?.html
        ? <div className={`aut-mail-frame${phone ? "" : " is-wide"}`}><iframe title="The email, drawn as it is sent" sandbox="" srcDoc={layout.data.html} /></div>
        : <div className="aut-mail-sheet">
        <p className="aut-mail-subject">{mail.subject || "Your subject goes here"}</p>
        {blocks.length === 0 && <p className="text-app-muted">Your words go here.</p>}
        {blocks.map((b, i) =>
          b.kind === "section" ? <p key={i} className="font-display text-[20px]/[1.25]">{b.title}</p>
            : b.kind === "list" ? <ul key={i} className="list-disc pl-5">{b.items.map((item, j) => <li key={j}>{item}</li>)}</ul>
            : <p key={i}>{b.lines.map(line)}</p>)}
      </div>}
      <p className="text-[13px]/[1.5] text-app-muted">Shown as it would look for a made-up reader called {SAMPLE.first_name}. Each member sees her own name.</p>
    </figure>
  );
}
