import * as React from "react";
import { Link } from "@tanstack/react-router";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";
import { LEGAL_LIVE, LEGAL_PAGES } from "./facts";
import type { Block, LegalDoc, Rich } from "./content";

const num = (i: number) => String(i + 1).padStart(2, "0");

function RichText({ value }: { value: Rich }) {
  if (typeof value === "string") return value;
  return value.map((part, i) =>
    typeof part === "string" ? <React.Fragment key={i}>{part}</React.Fragment>
    : "strong" in part ? <strong key={i} className="font-semibold">{part.strong}</strong>
    : "mailto" in part ? <a key={i} href={"mailto:" + part.mailto} className="twc-inlink">{part.mailto}</a>
    : <Link key={i} to={part.href} className="twc-inlink">{part.text}</Link>,
  );
}

function LegalBlock({ block }: { block: Block }) {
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

/** /privacy, /terms and /code-of-conduct on the canvas page frame: document tabs, the page head, a draft notice while
 *  any legal fact is missing (naming the sections it leaves out), then "On this page" beside numbered sections. */
export function LegalPage({ doc, path }: { doc: LegalDoc; path: (typeof LEGAL_PAGES)[number]["to"] }) {
  const label = LEGAL_PAGES.find((p) => p.to === path)?.label;
  return (
    <AppPage>
      <AppNav />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-phd">
          <div className="flex min-w-0 flex-col gap-5">
            <nav aria-label="Legal documents" className="flex flex-wrap gap-2">
              {LEGAL_PAGES.map((p) => (
                <Link
                  key={p.to}
                  to={p.to}
                  aria-current={p.to === path ? "page" : undefined}
                  className="twc-choice text-sb-ink no-underline aria-[current=page]:bg-sb-ink aria-[current=page]:text-sb-paper"
                >
                  {p.label}
                </Link>
              ))}
            </nav>
            <div className="min-w-0">
              <p className="twc-eyebrow">{label}</p>
              <h1 className="twc-display">{doc.title}</h1>
              <p className="twc-lede">{doc.lede}</p>
            </div>
            {doc.effectiveDate && <p className="twc-eyebrow">In effect since {doc.effectiveDate}</p>}
            {!LEGAL_LIVE && (
              <div role="note" aria-labelledby="draft-title" className="twc-notice max-w-[68ch]">
                <h2 id="draft-title" className="twc-notice__title">Draft, not in effect</h2>
                <p>This page is being prepared and isn’t in effect yet. Parts that wait on details from the club are left out rather than guessed.</p>
                {doc.omitted.length > 0 && (
                  <p>Still to come: {doc.omitted.map((o) => o.title).join(", ")}.</p>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="twc-sec">
          <div className="twc-split--aside twc-split">
            <nav aria-labelledby="toc-h" className="flex flex-col gap-3 lg:sticky lg:top-28">
              <span id="toc-h" className="twc-eyebrow">On this page</span>
              <ul className="twc-toc">
                {doc.sections.map((s, i) => (
                  <li key={s.id}><a href={"#" + s.id}><span className="twc-index">{num(i)}</span>{s.toc}</a></li>
                ))}
              </ul>
            </nav>
            <article className="flex min-w-0 max-w-[68ch] flex-col gap-12 text-[17px] leading-[1.65]">
              {doc.sections.map((s, i) => (
                <section key={s.id} id={s.id} aria-labelledby={s.id + "-title"} className="flex scroll-mt-[100px] flex-col gap-4">
                  <h2 id={s.id + "-title"} className="twc-h3 flex items-baseline gap-3">
                    <span className="twc-index text-base">{num(i)}</span> {s.title}
                  </h2>
                  {s.blocks.map((block, j) => <LegalBlock key={j} block={block} />)}
                </section>
              ))}
            </article>
          </div>
        </section>
      </main>
      <AppFooter />
    </AppPage>
  );
}
