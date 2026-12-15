import * as React from "react";
import { FormCard, FormsListPanel, NewFormPanel } from "@/features/admin/FormsListPanel";
import { BuiltInFormPanel, CustomFormPanel } from "@/features/admin/FormPage";
import type { FormTab } from "@/features/admin/format";
import { adminForms, adminSeeds } from "@/showcase/admin-fixtures";
import { Seeded } from "@/showcase/Seeded";
import { NothingLeaves } from "@/showcase/events-kit";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import { Button } from "@/ui";

/** The form page's own column (admin_.forms.$formId.tsx): a panel's parts are a fragment, spaced by it. */
const Page = ({ children }: { children: React.ReactNode }) => <div className="flex w-full flex-col gap-6">{children}</div>;

/** A custom form's page, its tabs kept here as the route keeps them in the address. */
function CustomForm() {
  const [tab, setTab] = React.useState<FormTab>("answers");
  return <CustomFormPanel id="f-salon" tab={tab} onTab={setTab} />;
}

/** Opened from its button, as a card's Duplicate opens it: mounting it moves the focus to its Name, so the workbench
 *  never draws it on load, and Cancel or Escape closes it and gives the focus back. */
function CopyForm() {
  const [open, setOpen] = React.useState(false);
  const opener = React.useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); requestAnimationFrame(() => opener.current?.focus()); };
  return open
    ? <NewFormPanel from={adminForms[0]!} onClose={close} />
    : <Button ref={opener} variant="outline" size="compact" onClick={() => setOpen(true)}>Duplicate “{adminForms[0]!.name}”</Button>;
}

const entry: Entry = {
  id: "admin-forms", name: "Forms, FormCard, a form’s page", group: "Admin", source: "src/features/admin/FormsListPanel.tsx",
  use: "/admin/forms and /admin/forms/<id>: the built-in and custom forms as cards, a new one started, and one form’s answers, questions and settings.",
  render: () => (
    <NothingLeaves><Seeded data={adminSeeds}>
      <Stage title="The list" on="app" className="block"><FormsListPanel /></Stage>
      <Stage title="FormCard" on="app">
        <State name="custom, open" className="w-72">
          <FormCard id="spec-salon" title="Salon RSVP" status="Open" where="/f/salon-rsvp" note="7 answers" stub={<span>3 questions</span>} onDuplicate={() => {}} onDelete={() => {}} />
        </State>
        <State name="deleting" className="w-72">
          <FormCard id="spec-old" title="Summer picnic" status="Closed" note="23 answers" stub={<span>3 questions</span>} onDuplicate={() => {}} onDelete={() => {}} deleting />
        </State>
      </Stage>
      <Stage title="NewFormPanel, from a copy" on="app" className="block">
        <State name="Duplicate pressed"><CopyForm /></State>
      </Stage>
      <Stage title="A built-in form: Contact" on="app" className="block"><Page><BuiltInFormPanel kind="contact" /></Page></Stage>
      <Stage title="A custom form: Answers, Questions, Settings" on="app" className="block"><Page><CustomForm /></Page></Stage>
    </Seeded></NothingLeaves>
  ),
};
export default entry;
