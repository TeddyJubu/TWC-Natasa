import * as React from "react";
import { Avatar, Button, Chip, EditButton, FactCell, OpenRow, OpenRowLink, Panel, Row, Section } from "@/ui";
import { Stage, type Entry } from "@/showcase/library-kit";

const nothing = () => {};

function EditDemo() {
  const [editing, setEditing] = React.useState(false);
  return (
    <Section title="Directory card" subtitle="How neighbors see you in the member directory" className="w-full" action={<EditButton card="directory card" editing={editing} onClick={() => setEditing(!editing)} />}>
      <dl className="air-form">
        <FactCell label="Craft">Ceramics</FactCell>
        <FactCell label="Neighborhood" icon="map-pin">Greenpoint</FactCell>
        <FactCell label="Website" empty add={{ field: "website", onClick: nothing }}>Not set</FactCell>
      </dl>
    </Section>
  );
}

const entry: Entry = {
  id: "section", name: "Section, Row, FactCell, OpenRow, Panel", group: "Display", source: "src/ui/section.tsx",
  use: "A part of a signed-in page and what it lists: facts on one line (Row) or in a grid (FactCell), rows that open something (OpenRow). Panel is the white card of the public pages.",
  render: () => (
    <>
      <Stage title="Section, with fields and Edit" on="app"><EditDemo /></Stage>
      <Stage title="Section rows" on="app">
        <Section rows title="Account" subtitle="Only you see this" className="w-full">
          <Row label="Email" icon="mail">ada@example.com</Row>
          <Row label="Website" empty icon="external-link" add={{ field: "website", onClick: nothing }}>Not set</Row>
          <Row label="About" top>A studio in Greenpoint that makes tableware for small restaurants, and teaches a beginners’ wheel class on Sunday mornings for anyone who turns up.</Row>
          <Row label="Status"><Chip tone="ok">Approved</Chip></Row>
        </Section>
      </Stage>
      <Stage title="Side section, rows that open" on="app">
        <Section side title="Neighbors to meet" className="w-full max-w-85">
          <ul>
            <li><OpenRow media={<Avatar size="sm" name="Ada Example" />} title="Ada Example" note="Ceramics · Greenpoint" /></li>
            <li><OpenRow media={<Avatar size="sm" name="Marisol Sample" />} title="Marisol Sample-Testington of the Long Name" note="Photographer · Sunnyside" /></li>
            <li><OpenRowLink to="/events" title="All events" /></li>
          </ul>
        </Section>
      </Stage>
      <Stage title="Panel">
        <Panel className="max-w-80 flex-1 basis-60"><h3 className="twc-s3">Come as you are</h3><p className="mt-3">A white card for something read on its own.</p></Panel>
        <Panel dark className="max-w-80 flex-1 basis-60"><h3 className="twc-s3">Dark</h3><p className="my-3">The same on ink.</p><Button variant="paper" size="compact">Join us</Button></Panel>
      </Stage>
    </>
  ),
};
export default entry;
