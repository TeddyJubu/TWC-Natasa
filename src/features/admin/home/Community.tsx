// In the community: this week's question, the Monday Highlight, and what members wrote in the last seven days. Look: week.css.
import { useQuery } from "@tanstack/react-query";
import { QueryGate } from "@/ui";
import { adminHomeQuery } from "../queries";
import { Block, Line } from "./block";

export function Community() {
  const home = useQuery(adminHomeQuery);
  return (
    <Block id="home-community" title="In the community">
      <QueryGate query={home} what="the community’s week" rows={4}>
        {({ community: c }) => (
          <ul className="ah-lines">
            <Line label={c.question?.question ?? "No question this week"} note="This week’s question" value={c.question?.answers ?? 0} page="question" />
            <Line label={c.highlights[1].name ?? "Nobody picked yet"} note="Next Monday’s highlight" value="" page="highlights" />
            <Line label="Posts and replies" note="Last 7 days" value={c.posts + c.replies} />
            <Line label="Messages in the rooms" note="Last 7 days" value={c.roomMessages} />
          </ul>
        )}
      </QueryGate>
    </Block>
  );
}
