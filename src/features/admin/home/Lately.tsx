// Lately: the last things an admin, or the site itself, did. Look: foot.css.
import { useQuery } from "@tanstack/react-query";
import { Empty, QueryGate } from "@/ui";
import { adminActivityQuery } from "../queries";
import { Block } from "./block";

/** How many of the newest entries Home shows; the rest are on Admin activity. */
export const LATELY = 6;

export function Lately() {
  const activity = useQuery(adminActivityQuery("", 1));
  return (
    <Block id="home-lately" title="Lately" more={{ page: "activity", label: "All activity" }}>
      <QueryGate query={activity} what="the latest activity" rows={4}>
        {({ entries }) => (entries.length === 0 ? <Empty>Nothing has been done here yet.</Empty> : (
          <ol className="ah-lines">
            {entries.slice(0, LATELY).map((e) => <li key={e.key} className="ah-line py-3"><p className="text-[15px]/[1.4]">{e.text}</p><p className="text-[13px] text-app-muted">{e.actor}</p></li>)}
          </ol>
        ))}
      </QueryGate>
    </Block>
  );
}
