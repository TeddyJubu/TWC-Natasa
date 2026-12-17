// What a member will see, drawn as she writes it: the automation email's subject and words with the tags filled for a
// made-up member, read by the same rules as the mail that is sent (email-text.ts). The links are drawn, never followed.
import { FACT, buttonOf, readText, type Line } from "@/features/notifications/email-text";
import { fillTags } from "./graph";
import { SAMPLE, sampleTags } from "./story";

export function EmailPreview({ subject, body }: { subject: string; body: string }) {
  const origin = typeof window === "undefined" ? "https://example.com" : window.location.origin;
  const tags = sampleTags(origin);
  const { blocks } = readText(fillTags(body, tags), origin);
  const button = buttonOf(blocks);
  const line = (l: Line, i: number) => {
    if (l.kind === "action") return <span key={i} className={l === button ? "aut-mail-btn" : "aut-mail-link"}>{l.label ?? l.url}</span>;
    const fact = FACT.exec(l.text.trim());
    return <span key={i} className="block">{fact ? <><strong>{fact[1]}:</strong> {fact[2]}</> : l.text}</span>;
  };
  return (
    <figure aria-label="What she’ll see" className="aut-mail">
      <figcaption className="twc-eyebrow">What she’ll see</figcaption>
      <div className="aut-mail-sheet">
        <p className="aut-mail-subject">{fillTags(subject, tags).trim() || "Your subject goes here"}</p>
        {blocks.length === 0 && <p className="text-app-muted">Your words go here.</p>}
        {blocks.map((b, i) =>
          b.kind === "section" ? <p key={i} className="font-display text-[20px]/[1.25]">{b.title}</p>
            : b.kind === "list" ? <ul key={i} className="list-disc pl-5">{b.items.map((item, j) => <li key={j}>{item}</li>)}</ul>
            : <p key={i}>{b.lines.map(line)}</p>)}
      </div>
      <p className="text-[13px]/[1.5] text-app-muted">Shown as it would look for a made-up member called {SAMPLE.first_name}. Each member sees her own name.</p>
    </figure>
  );
}
