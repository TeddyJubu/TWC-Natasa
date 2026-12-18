import * as React from "react";
import { Changing, Disclosure, DisclosureMark, ShowMore } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function More() {
  const [shown, set] = React.useState(12);
  const [busy, setBusy] = React.useState(false);
  return <ShowMore busy={busy} note={<>Showing <Changing value={shown} roll>{shown}</Changing> of 48</>} onClick={() => { setBusy(true); setTimeout(() => { set((n) => n + 12); setBusy(false); }, 1200); }} />;
}
function Fold() {
  const [open, set] = React.useState(false);
  return <button type="button" aria-expanded={open} onClick={() => set(!open)} className="twc-link twc-hit inline-flex items-center gap-2 text-sm"><DisclosureMark />3 earlier messages</button>;
}

const entry: Entry = {
  id: "disclosure", name: "Disclosure, ShowMore", group: "Navigation", source: "src/ui/disclosure.tsx",
  use: "Words most people can skip, opened in place. Give several the same `name` and opening one closes the others.",
  render: () => (
    <>
      <Stage title='look="faq"' className="block">
        {["Who is it for?", "Can I come to one event before I join, to see whether it is for me?", "What does it cost?"].map((q, i) => (
          <Disclosure key={q} look="faq" name="demo-faq" open={i === 0} lead={<span className="twc-index">0{i + 1}</span>} label={q}><p className="pb-6 max-w-[60ch]">Women who run a business, or are about to, in the five boroughs. Come to a coffee first and see.</p></Disclosure>
        ))}
      </Stage>
      <Stage title='look="ring" · a tier’s benefits, its list drawing the rules'>
        <ul className="w-80 list-none border-t border-sb-ink p-0">
          {[["Member price on workshops and panels", "Pay the member price, and pitch us a topic of your own.", false], ["Unlimited news feed posts, and a line long enough to wrap", "Post as often as you like.", true]].map(([label, words, open]) => (
            <li key={String(label)} className="border-b border-sb-ink/20"><Disclosure look="ring" label={label} open={!!open}><p className="pb-2 pl-7 text-[12.5px]">{words}</p></Disclosure></li>
          ))}
        </ul>
      </Stage>
      <Stage title='look="line" · one centred line'>
        <div className="w-72 text-center text-[13px]"><Disclosure look="line" label="Her facts"><p className="pb-3">Name, work and where.</p></Disclosure><Disclosure look="line" label="Her answers" open><p className="pb-3">What she wrote.</p></Disclosure></div>
      </Stage>
      <Stage title='look="tray" · in an admin card' on="app">
        <State name="closed" className="w-72"><Disclosure className="w-full" label="Message"><p className="px-3.5 pb-3">I would love to host a coffee.</p></Disclosure></State>
        <State name="open" className="w-72"><Disclosure className="w-full" label="Notes (2)" open><p className="px-3.5 pb-3">Called her on Tuesday.</p></Disclosure></State>
      </Stage>
      <Stage title='look="fold" and look="row"' on="app" className="block">
        <Disclosure look="fold" className="border-t border-ink/15" label="Favorites" headingClassName="font-serif text-2xl" aside={<span className="text-xs text-sb-muted">All members</span>}><p className="pb-4">Her answers.</p></Disclosure>
        <Disclosure look="row" className="border-y border-app-rule" summaryClassName="min-h-16" label={<span className="flex-1">Ada Example</span>}><p className="pb-4">What she answered.</p></Disclosure>
      </Stage>
      <Stage title="A button’s mark, and ShowMore" on="app">
        <State name="aria-expanded"><Fold /></State>
        <State name="ShowMore"><More /></State>
        <State name="busy"><ShowMore busy onClick={() => {}} /></State>
      </Stage>
    </>
  ),
};
export default entry;
