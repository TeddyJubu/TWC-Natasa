import { AutomationsPanel, RecipeCards } from "@/features/automations/AutomationsPanel";
import { automationsQuery } from "@/features/automations/queries";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import { HANG, REFUSE, Staged, type Answer } from "@/showcase/admin-tools-stage";
import { listSeeds } from "@/showcase/admin-tools-fixtures";

const at = (name: string, opts: { data?: ReturnType<typeof listSeeds>; failed?: boolean; answer?: Answer; press?: string; fill?: Record<string, string> } = {}) => (
  <State name={name} className="w-full">
    <Staged data={opts.data ?? listSeeds()} failed={opts.failed ? [automationsQuery.queryKey] : []} answer={opts.answer} press={opts.press} fill={opts.fill}>
      <AutomationsPanel />
    </Staged>
  </State>
);

const entry: Entry = {
  id: "admin-automations", name: "Automations: the list", group: "Admin", source: "src/features/automations/AutomationsPanel.tsx",
  use: "Every email automation on /admin/automations, as cards with their counts, and the ready-made ones a new one starts from.",
  render: () => (
    <>
      <Stage title="AutomationsPanel" on="app" className="grid grid-cols-1 gap-y-10">
        {at("three automations: on, off, a draft")}
        {at("a copy on its way", { answer: HANG, press: "Duplicate Welcome a new member" })}
        {at("the copy refused", { answer: REFUSE("We couldn’t copy that automation right now."), press: "Duplicate After the supper" })}
        {at("none yet", { data: listSeeds([]) })}
        {at("couldn’t load", { data: [], failed: true })}
        {at("loading", { data: [] })}
      </Stage>
      <Stage title="New automation" on="app" className="grid grid-cols-1 gap-y-10">
        <State name="what it may start from (in a dialog on the page)" className="w-full"><div className="w-full max-w-160"><RecipeCards making={null} onStart={() => {}} /></div></State>
        <State name="the one pressed, being made" className="w-full"><div className="w-full max-w-160"><RecipeCards making="welcome" onStart={() => {}} /></div></State>
      </Stage>
    </>
  ),
};
export default entry;
