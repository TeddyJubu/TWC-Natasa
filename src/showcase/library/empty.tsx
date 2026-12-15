import { ButtonLink, Empty } from "@/ui";
import { Stage, type Entry } from "@/showcase/library-kit";

const entry: Entry = {
  id: "empty", name: "Empty", group: "Display", source: "src/ui/empty.tsx",
  use: "A list with nothing in it yet, or a part closed to her: what will be here, and the one thing to do next.",
  render: () => (
    <>
      {(["app", "public"] as const).map((on) => (
        <Stage key={on} title={`On ${on} pages`} on={on} className="flex-col items-stretch">
          <Empty icon="calendar-days" title="No events on the calendar yet" action={<ButtonLink to="/events" variant="outline" size="compact">See past events</ButtonLink>}>We’ll post the next one here.</Empty>
          <Empty>No introductions yet. As more neighbors join the directory, they’ll appear here.</Empty>
          <Empty icon={null}>No members match.</Empty>
        </Stage>
      ))}
    </>
  ),
};
export default entry;
