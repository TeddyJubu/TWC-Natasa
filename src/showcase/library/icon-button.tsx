import { Icon, IconButton } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "icon-button", name: "IconButton", group: "Actions", source: "src/ui/button.tsx",
  use: "An action small enough to be one drawing: next, previous, close, delete. Its label is read out and shown on hover.",
  render: () => (
    <Stage title="Looks and leans" on="app">
      <State name='lean="left"'><IconButton label="Previous page" lean="left"><Icon name="arrow-left" className="size-4.5" /></IconButton></State>
      <State name='lean="right"'><IconButton label="Next page" lean="right"><Icon name="arrow-right" className="size-4.5" /></IconButton></State>
      <State name='lean="turn"'><IconButton label="Close" lean="turn"><Icon name="x" className="size-4.5" /></IconButton></State>
      <State name='look="plain"'><IconButton label="Delete this post" look="plain"><Icon name="trash" className="size-4" /></IconButton></State>
      <State name="disabled"><IconButton label="Previous page" disabled><Icon name="arrow-left" className="size-4.5" /></IconButton></State>
      <State name="busy"><IconButton label="Archive" busy><Icon name="archive" className="size-4.5" /></IconButton></State>
      <State name='look="plain" busy'><IconButton label="Duplicate" look="plain" busy><Icon name="copy" className="size-4" /></IconButton></State>
      <State name='aria-pressed (a star)'><IconButton label="Unstar" look="plain" aria-pressed><Icon name="star" className="size-4 fill-current" /></IconButton></State>
      <State name='look="solid"'><IconButton label="Send reply" look="solid" lean="right"><Icon name="send" /></IconButton></State>
      <State name='look="corner" (on a photo)'>
        <span className="relative block size-24 bg-sb-stone-shelf"><IconButton label="Remove photo 1" look="corner" lean="turn" className="absolute top-1.5 right-1.5"><Icon name="x" /></IconButton></span>
      </State>
    </Stage>
  ),
};
export default entry;
