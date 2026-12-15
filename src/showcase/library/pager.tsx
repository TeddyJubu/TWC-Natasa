import * as React from "react";
import { ArrowButton, BackButton, BackLink, Breadcrumb, Changing, Pager } from "@/ui";
import { Link } from "@tanstack/react-router";
import { Stage, State, type Entry } from "@/showcase/library-kit";

function Demo({ words }: { words?: boolean }) {
  const [page, set] = React.useState(1);
  return <Pager label="Demo pages" {...(words && { prev: "Newer", next: "Older" })} atStart={page === 1} atEnd={page === 3} onPrev={() => set(page - 1)} onNext={() => set(page + 1)}>Page <Changing value={page} roll>{page}</Changing> of 3</Pager>;
}

const entry: Entry = {
  id: "pager", name: "Pager, BackLink, Breadcrumb", group: "Navigation", source: "src/ui/pager.tsx",
  use: "Going through a list, a carousel or the months, and going back. At the end of a list the arrow fades but keeps the focus.",
  render: () => (
    <>
      <Stage title="Pager" on="app">
        <State name="arrows"><Demo /></State>
        <State name="words"><Demo words /></State>
      </Stage>
      <Stage title="ArrowButton: a carousel, the months">
        <State name="previous, at the start"><ArrowButton dir="prev" label="Previous profiles" end onClick={() => {}} /></State>
        <State name="next"><ArrowButton dir="next" label="Next profiles" onClick={() => {}} /></State>
      </Stage>
      <Stage title='BackLink look="caps"'><BackLink to="/events" look="caps">All events</BackLink></Stage>
      <Stage title='BackLink look="plain", BackButton' on="app">
        <BackLink to="/admin/forms">Back to forms</BackLink>
        <BackButton onClick={() => {}}>Inbox</BackButton>
      </Stage>
      <Stage title="Breadcrumb" on="app"><Breadcrumb trail={[<Link key="d" to="/directory">Directory</Link>]} here="Ada Example" /></Stage>
    </>
  ),
};
export default entry;
