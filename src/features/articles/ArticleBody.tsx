// An article's words as elements (format.ts): paragraphs, subheadings, lists, bold, italic and links. Nothing is HTML.
import * as React from "react";
import { blocks, type Inline } from "./format";

function Line({ parts }: { parts: Inline[] }) {
  return parts.map((p, i) => {
    let node: React.ReactNode = p.text;
    if (p.href) node = <a href={p.href} target="_blank" rel="nofollow ugc noopener noreferrer" className="text-sb-blue-ink underline underline-offset-[3px]">{node}</a>;
    if (p.italic) node = <em>{node}</em>;
    if (p.bold) node = <strong className="font-semibold">{node}</strong>;
    return <React.Fragment key={i}>{node}</React.Fragment>;
  });
}

export function ArticleBody({ body }: { body: string }) {
  return (
    <div className="twc-measure flex flex-col gap-5 text-[18px]/[1.65] break-words">
      {blocks(body).map((b, i) =>
        b.kind === "h" ? <h2 key={i} className="twc-h3 mt-3"><Line parts={b.text} /></h2>
          : b.kind === "ul" ? <ul key={i} className="list-disc pl-6">{b.items.map((it, j) => <li key={j}><Line parts={it} /></li>)}</ul>
          : <p key={i}>{b.lines.map((l, j) => <React.Fragment key={j}>{j > 0 && <br />}<Line parts={l} /></React.Fragment>)}</p>,
      )}
    </div>
  );
}

/** The formatting help under the editor. */
export const FORMAT_HELP = "A blank line starts a new paragraph. “## ” starts a subheading, “- ” a list item. **Bold**, *italic*, and https:// links work.";
