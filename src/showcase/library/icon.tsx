import { Icon, ICON_NAMES } from "@/ui";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "icon", name: "Icon", group: "Display", source: "src/ui/icon.tsx",
  use: "The one set, by name. weight=\"light\" is the thinner line beside the public pages’ type; look=\"brand\" is Instagram’s own gradient, in the site footer. Always decorative: the control or the words beside it name it.",
  render: () => (
    <>
      <Stage title="All of them" on="app" className="gap-0">
        {ICON_NAMES.map((name) => <span key={name} className="flex w-32 flex-col items-center gap-2 py-3"><Icon name={name} className="size-5" /><span className="font-plex text-[11px] opacity-60">{name}</span></span>)}
      </Stage>
      <Stage title='weight="light"'>{(["arrow-right", "arrow-up-right", "clock", "map-pin", "plus"] as const).map((name) => <Icon key={name} name={name} weight="light" className="size-5" />)}</Stage>
      <Stage title='look="brand"'><Icon name="instagram" look="brand" /><Icon name="instagram" look="brand" className="size-5" /></Stage>
    </>
  ),
};
export default entry;
