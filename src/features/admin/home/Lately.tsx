// Lately: the last things an admin, or the site itself, did. Look: foot.css.
import { useQuery } from "@tanstack/react-query";
import { Empty, QueryGate } from "@/ui";
import { formatDateTime } from "../format";
import { adminActivityQuery } from "../queries";
import { Block } from "./block";
import { ago, useNow } from "./start-now";

/** How many of the newest entries Home shows; the rest are on Admin activity. */
export const LATELY = 6;

/** The server's sentences start in lower case, after a name on Admin activity; here each one starts a line. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function Lately() {
  const activity = useQuery(adminActivityQuery("", 1));
  const now = useNow();
  return (
    <Block id="home-lately" title="Lately" more={{ page: "activity", label: "All activity" }}>
      <QueryGate query={activity} what="the latest activity" rows={4}>
        {({ entries }) => (entries.length === 0 ? <Empty>Nothing has been done here yet.</Empty> : (
          <ol className="ahf-log">
            {entries.slice(0, LATELY).map((e) => (
              <li key={e.key}>
                <p>{sentence(e.text)}</p>
                <p className="ahf-log__by">{e.actor}, <time dateTime={e.at} title={formatDateTime(e.at)}>{now === null ? formatDateTime(e.at) : ago(e.at, now)}</time></p>
              </li>
            ))}
          </ol>
        ))}
      </QueryGate>
    </Block>
  );
}
