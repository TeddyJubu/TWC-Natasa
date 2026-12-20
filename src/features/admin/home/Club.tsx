// The club: how it has grown, where its members are, its plans and its payments. Look: club.css.
import { useQuery } from "@tanstack/react-query";
import { QueryGate } from "@/ui";
import { adminHomeQuery } from "../queries";
import { Block, Line } from "./block";

export function Club() {
  const home = useQuery(adminHomeQuery);
  return (
    <Block id="home-club" title="The club" more={{ page: "members", label: "All members" }}>
      <QueryGate query={home} what="the club’s figures" rows={4}>
        {({ members: m }) => (
          <ul className="ah-lines">
            <Line label="Members" note={`${m.joined30} joined in the last 30 days`} value={m.approved} page="members" />
            <Line label="Not signed up yet" note="On file from the old site" value={m.notSignedUp} page="members" />
          </ul>
        )}
      </QueryGate>
    </Block>
  );
}
