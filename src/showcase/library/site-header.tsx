import { AppFooter, AppNav } from "@/app/layout/AppLayout";
import { Seeded } from "@/showcase/Seeded";
import { Stage, type Entry } from "@/showcase/library-kit";

const viewer = (signedIn: boolean) => [[["viewer"], { signedIn, member: signedIn, admin: false, declined: false }]] as const;
const entry: Entry = {
  id: "site-header", name: "Site header and footer", group: "Navigation", source: "src/app/layout/AppLayout.tsx",
  use: "On every public page. Past the page’s first section the header shrinks to the three stars: scroll /membership to see it.",
  render: () => (
    <>
      <Stage title="A visitor" className="block p-0 sm:p-0"><Seeded data={viewer(false)}><AppNav /></Seeded></Stage>
      <Stage title="A member" className="block p-0 sm:p-0"><Seeded data={viewer(true)}><AppNav /></Seeded></Stage>
      <Stage title="The footer" className="block p-0 sm:p-0"><AppFooter /></Stage>
    </>
  ),
};
export default entry;
