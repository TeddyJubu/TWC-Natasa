import { Icon, menuRowClass, Popover, PopoverPanel, PopoverTrigger, buttonClass } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "popover", name: "Popover", group: "Overlays", source: "src/ui/popover.tsx",
  use: "More about one thing, beside it, with the page still in reach. The bell, the account menu, Me too. A list of things to do is a Menu.",
  render: () => (
    <Stage title="Open it" on="app" className="min-h-[420px]">
      <State name='look="sheet"'>
        <Popover>
          <PopoverTrigger className={buttonClass({ variant: "outline" })}>News</PopoverTrigger>
          <PopoverPanel align="start" className="w-72 p-4 text-sm">Nothing yet. We’ll put news for you here.</PopoverPanel>
        </Popover>
      </State>
      <State name="places to go (menuRowClass)">
        <Popover>
          <PopoverTrigger className={buttonClass({ variant: "outline" })}>Account</PopoverTrigger>
          <PopoverPanel align="start" className="min-w-60">
            <ul>
              <li><a href="#popover" aria-current="location" className={menuRowClass()}><Icon name="id-card" className="size-4" />Directory card</a></li>
              <li><a href="#popover" className={menuRowClass()}><Icon name="mail" className="size-4" />Notifications</a></li>
              <li><button type="button" className={menuRowClass()}><Icon name="log-out" className="size-4" />Sign out</button></li>
            </ul>
          </PopoverPanel>
        </Popover>
      </State>
      <State name='look="soft"'>
        <Popover>
          <PopoverTrigger className={buttonClass({ variant: "outline" })}>Me too · 2</PopoverTrigger>
          <PopoverPanel look="soft" align="start" className="w-72 p-4 text-sm">Ines Moreau · Brooklyn</PopoverPanel>
        </Popover>
      </State>
    </Stage>
  ),
};
export default entry;
