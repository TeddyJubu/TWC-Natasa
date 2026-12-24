import * as React from "react";
import { Link } from "@tanstack/react-router";
import { previewOn } from "@/app/site-preview";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { Chip, Notice, TextAnchor, TextLink } from "@/ui";
import { LEGAL_DOCS, openItems, type Block, type LegalDoc, type Reviewer, type Rich } from "./content";
import { LEGAL_PAGES, type LegalPath } from "./pages";

const num = (i: number) => String(i + 1).padStart(2, "0");
const WHO: Record<Reviewer, string> = { owner: "the owner", lawyer: "a lawyer" };

function RichText({ value }: { value: Rich }) {
  if (typeof value === "string") return value;
  return value.map((part, i) =>
    typeof part === "string" ? <React.Fragment key={i}>{part}</React.Fragment>
    : "strong" in part ? <strong key={i} className="font-semibold">{part.strong}</strong>
    : "mailto" in part ? <TextAnchor key={i} href={"mailto:" + part.mailto} className="[overflow-wrap:anywhere]">{part.mailto}</TextAnchor>
    // While the PIN is on, a router link would draw the unpublished site past it (AppFooter does the same).
    : previewOn() ? <TextAnchor key={i} href={part.to}>{part.text}</TextAnchor>
    : <TextLink key={i} to={part.to}>{part.text}</TextLink>,
  );
}

function LegalBlock({ block }: { block: Block }) {
  if ("needs" in block) return <Notice tone="pending" role="note" title={`Still to come from ${WHO[block.needs]}`}><p>{block.what}</p></Notice>;
  if ("h3" in block) return <h3 className="mt-2 font-display text-xl font-bold leading-snug">{block.h3}</h3>;
  if ("ul" in block) {
    return (
      <ul className="flex list-disc flex-col gap-2 pl-5">
        {block.ul.map((item, i) => <li key={i}><RichText value={item} /></li>)}
      </ul>
    );
  }
  return <p><RichText value={block.p} /></p>;
}

/** /privacy, /terms and /code-of-conduct on the canvas page frame: the three documents as links, the page head, then
 *  "On this page" beside numbered sections. While anything waits on the owner or a lawyer the page says it is a draft,
 *  and each gap and each section to approve is marked where it stands. */
export function LegalPage({ path, doc = LEGAL_DOCS[path] }: { path: LegalPath; doc?: LegalDoc }) {
  return (
    <AppPage>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="flex min-w-0 flex-col gap-5">
            <nav aria-label="Legal documents" className="flex flex-wrap gap-2">
              {LEGAL_PAGES.map((p) => (
                <Link key={p.to} to={p.to} aria-current={p.to === path ? "page" : undefined}
                  className="twc-choice text-sb-ink no-underline aria-[current=page]:bg-sb-ink aria-[current=page]:text-sb-paper">
                  {p.label}
                </Link>
              ))}
            </nav>
            <div className="min-w-0">
              <p className="twc-eyebrow">{LEGAL_PAGES.find((p) => p.to === path)?.label}</p>
              <h1 className="twc-display">{doc.title}</h1>
              <p className="twc-lede">{doc.lede}</p>
            </div>
            {openItems(doc).length > 0 && (
              <Notice tone="pending" role="note" title="Draft, not in effect" titleAs="h2" className="max-w-[68ch]">
                <p>This page isn’t in effect yet. Each part that still needs words or approval from the owner or a lawyer is marked.</p>
              </Notice>
            )}
          </div>
        </section>

        <section className="twc-sec">
          <div className="twc-split twc-split--aside">
            <nav aria-labelledby="toc-h" className="flex flex-col gap-3">
              <span id="toc-h" className="twc-eyebrow">On this page</span>
              <ul className="twc-toc">
                {doc.sections.map((s, i) => (
                  <li key={s.id}><a href={"#" + s.id}><span className="twc-index">{num(i)}</span>{s.toc}</a></li>
                ))}
              </ul>
            </nav>
            <article className="flex min-w-0 max-w-[68ch] flex-col gap-12 text-[17px] leading-[1.65]">
              {doc.sections.map((s, i) => (
                <section key={s.id} id={s.id} aria-labelledby={s.id + "-title"} className="flex flex-col gap-4">
                  <h2 id={s.id + "-title"} className="twc-h3 flex items-baseline gap-3">
                    <span className="twc-index text-base">{num(i)}</span> {s.title}
                  </h2>
                  {s.review && <p><Chip tone="pending" look="tag">Draft for {WHO[s.review]} to approve</Chip></p>}
                  {s.blocks.map((block, j) => <LegalBlock key={j} block={block} />)}
                </section>
              ))}
            </article>
          </div>
        </section>
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
