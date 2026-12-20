// What the site does on its own: the mail going out, the automations, Gmail and the calendar. Look: foot.css.
import { useQuery } from "@tanstack/react-query";
import { QueryGate } from "@/ui";
import { adminHomeQuery } from "../queries";
import { Block, Line } from "./block";

export function Running() {
  const home = useQuery(adminHomeQuery);
  return (
    <Block id="home-running" title="Running on its own">
      <QueryGate query={home} what="how the site is running" rows={3}>
        {({ running: r }) => (
          <ul className="ah-lines">
            <Line label="Email" note={r.outbox.stuck ? "Something is stuck" : "Going out as it should"} value={r.outbox.waiting} tone={r.outbox.stuck ? "warn" : undefined} />
            <Line label="Automations" note={`${r.automations.on} on`} value={r.automations.emails7} page="automations" />
          </ul>
        )}
      </QueryGate>
    </Block>
  );
}
