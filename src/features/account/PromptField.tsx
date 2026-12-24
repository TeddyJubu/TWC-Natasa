// One Lexicon prompt's field, on /account: in the panel beside her star and in the cards under it.
import * as React from "react";
import { Checkbox, Counter, Input, LineField, Radio, Textarea, TextButton } from "@/ui";
import { CHOICES, LIMITS, PROMPTS, promotionEnded, type AnswerValue, type Choice, type Place, type PromptId } from "@/features/lexicon/prompts";
import { filled } from "./lexicon-draft";

const blank = (id: PromptId): AnswerValue => {
  switch (PROMPTS[id].kind) {
    case "place": return { kind: "place", place: "" };
    case "places": return { kind: "places", places: [{ place: "" }] };
    case "name": return { kind: "name", name: "" };
    case "title": return { kind: "title", title: "" };
    case "line": return { kind: "line", text: "" };
    case "story": return { kind: "story", text: "" };
    case "list": return { kind: "list", items: [""] };
    case "promotion": return { kind: "promotion", text: "" };
    case "choice": return { kind: "choice", choice: "coffee" };
    case "link": return { kind: "link", url: "" };
  }
};

/**
 * One prompt's field. Without `onPick` (the panel beside her star) it offers no "Show on my card", and with `star={false}`
 * its label has no ★. `soft` draws the lighter boxes of the cards. `form` joins its fields to the Lexicon's form, so Enter saves.
 */
export function PromptField({ id, value, onChange, picked = false, canPick = false, onPick, idPrefix = "lexicon", star = true, soft, form }: {
  id: PromptId; value: AnswerValue | undefined; onChange: (v: AnswerValue | undefined) => void;
  picked?: boolean; canPick?: boolean; onPick?: () => void; idPrefix?: string; star?: boolean; soft?: boolean; form?: string;
}) {
  const fid = (key: string) => `${idPrefix}-${key}`;
  const p = PROMPTS[id];
  const v = value ?? blank(id);
  const label = `${star && p.required ? "★ " : ""}${p.label}`;
  const input = (key: string, text: string, set: (s: string) => void, opts: { max?: number; placeholder?: string; label?: string; type?: string } = {}) => {
    const field = { form, soft, id: fid(key), value: text, maxLength: opts.max ?? LIMITS.short, placeholder: opts.placeholder, "aria-label": opts.label };
    // Words wrap onto the next line instead of being cut; a link and a date stay one line.
    return opts.type
      ? <Input {...field} type={opts.type} onChange={(e) => set(e.currentTarget.value)} />
      : <LineField {...field} onValue={set} />;
  };
  let body: React.ReactNode;
  switch (v.kind) {
    case "place":
      body = <div className="grid gap-2 me-pair">
        {input(id, v.place, (s) => onChange({ ...v, place: s }), { placeholder: p.placeholder ?? "City or place" })}
        {input(`${id}-country`, v.country ?? "", (s) => onChange({ ...v, country: s }), { placeholder: "Country (optional)", label: `${p.label}: country` })}
      </div>;
      break;
    case "places": {
      const set = (places: Place[]) => onChange({ kind: "places", places });
      body = <div className="grid gap-2">
        {v.places.map((pl, i) => (
          <div key={i} className="grid gap-2 me-pair">
            {input(i === 0 ? id : `${id}-${i}`, pl.place, (s) => set(v.places.map((x, j) => (j === i ? { ...x, place: s } : x))), { placeholder: "City or place", label: i ? `${p.label}: place ${i + 1}` : undefined })}
            {input(`${id}-${i}-country`, pl.country ?? "", (s) => set(v.places.map((x, j) => (j === i ? { ...x, country: s } : x))), { placeholder: "Country (optional)", label: `${p.label}: country ${i + 1}` })}
          </div>
        ))}
        {v.places.length < LIMITS.places && <TextButton look="tool" className="justify-self-start" onClick={() => set([...v.places, { place: "" }])}>Add another place</TextButton>}
      </div>;
      break;
    }
    case "name": body = input(id, v.name, (s) => onChange({ ...v, name: s }), { placeholder: p.placeholder }); break;
    case "title":
      body = <div className="grid gap-2 me-pair">
        {input(id, v.title, (s) => onChange({ ...v, title: s }), { max: LIMITS.line, placeholder: "Title" })}
        {input(`${id}-by`, v.by ?? "", (s) => onChange({ ...v, by: s }), { placeholder: "By (optional)", label: `${p.label}: by` })}
      </div>;
      break;
    case "line": body = input(id, v.text, (s) => onChange({ ...v, text: s }), { max: LIMITS.line }); break;
    case "story":
      body = <>
        <Textarea soft={soft} id={fid(id)} value={v.text} maxLength={LIMITS.story} rows={4} aria-describedby={fid(`${id}-count`)} onChange={(e) => onChange({ ...v, text: e.currentTarget.value })} />
        <Counter id={fid(`${id}-count`)} count={v.text.length} max={LIMITS.story} className="justify-self-end" />
      </>;
      break;
    case "list": {
      const set = (items: string[]) => onChange({ kind: "list", items });
      body = <div className="grid gap-2">
        {v.items.map((item, i) => <React.Fragment key={i}>{input(i === 0 ? id : `${id}-${i}`, item, (s) => set(v.items.map((x, j) => (j === i ? s : x))), { max: LIMITS.item, label: i ? `${p.label}: ${i + 1}` : undefined })}</React.Fragment>)}
        {v.items.length < LIMITS.items && <TextButton look="tool" className="justify-self-start" onClick={() => set([...v.items, ""])}>Add another</TextButton>}
      </div>;
      break;
    }
    case "promotion":
      body = <div className="grid gap-2 me-pair">
        {input(id, v.text, (s) => onChange({ ...v, text: s }), { max: LIMITS.line })}
        {input(`${id}-ends`, v.ends ?? "", (s) => onChange({ ...v, ends: s || undefined }), { type: "date", label: `${p.label}: ends` })}
        {promotionEnded(v) && <p className="text-sm">This promotion has ended, so nobody sees it now. Give it a later date, or clear it.</p>}
      </div>;
      break;
    case "link":
      body = input(id, v.url, (s) => onChange({ kind: "link", url: s }), { max: LIMITS.url, placeholder: p.placeholder, type: "url" });
      break;
    case "choice":
      body = <div role="radiogroup" aria-labelledby={fid(`${id}-label`)} className="flex flex-wrap gap-4 text-sm max-sm:gap-x-3 max-sm:gap-y-0">
        {(Object.keys(CHOICES) as Choice[]).map((c) => (
          <Radio key={c} compact name={fid(id)} label={CHOICES[c]} checked={value?.kind === "choice" && value.choice === c} onChange={() => onChange({ kind: "choice", choice: c })} />
        ))}
        {value && <TextButton look="tool" className="min-w-11 justify-center max-sm:justify-start" onClick={() => onChange(undefined)}>Clear</TextButton>}
      </div>;
      break;
  }
  const answered = filled(value);
  return (
    <div className="air-ask grid gap-1.5">
      {v.kind === "choice"
        ? <span id={fid(`${id}-label`)} className="air-lbl">{label}</span>
        : <label htmlFor={fid(id)} className="air-lbl">{label}</label>}
      {body}
      {onPick && (answered || picked) && id !== "looking_for" && v.kind !== "link" && (
        <Checkbox compact checked={picked} id={fid(`${id}-pick`)} disabled={!picked && !canPick} onChange={onPick} label={`Show on my card${!picked && !canPick ? ` (up to ${LIMITS.cardAnswers})` : ""}`} />
      )}
    </div>
  );
}
