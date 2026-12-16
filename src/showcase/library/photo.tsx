import * as React from "react";
import { Button, Photo } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import coffee from "@/assets/photography/home/tile-coffee-group.webp";
import workshop from "@/assets/photography/home/tile-group-garden.webp";

/** Asked for afresh each time, so the arrival can be seen. */
function ArriveDemo() {
  const [n, setN] = React.useState(0);
  return <div className="flex flex-col items-start gap-3"><Photo key={n} src={n ? `${workshop}?${n}` : undefined} alt="" className="aspect-4/3 w-60" /><Button size="compact" variant="outline" onClick={() => setN(n + 1)}>Load the photo</Button></div>;
}

const entry: Entry = {
  id: "photo", name: "Photo, Img", group: "Display", source: "src/ui/photo.tsx",
  use: "A photograph on a public page, in the canvas’s film frame. Img is the bare picture, for a frame of your own. Both fade in as they land and give way to fallback when they can’t.",
  render: () => (
    <Stage title="Film photo">
      <State name="photo"><Photo src={coffee} alt="" className="aspect-4/3 w-60" /></State>
      <State name="failed, no fallback"><Photo src="/missing.webp" alt="" className="aspect-4/3 w-60" /></State>
      <State name="failed, with a fallback"><Photo src="/missing.webp" alt="" className="aspect-4/3 w-60" fallback={<div className="grid aspect-4/3 w-60 place-items-center bg-sb-lime font-serif text-4xl">AE</div>} /></State>
      <State name="arriving"><ArriveDemo /></State>
    </Stage>
  ),
};
export default entry;
