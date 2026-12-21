// Everything: every admin page by area, with what it holds, so nothing is more than one press from Home. Look: foot.css.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ADMIN_AREAS } from "@/app/layout/shell-nav";
import { Chip, QueryGate } from "@/ui";
import { adminHomeQuery } from "../queries";
import { useMailOn, useWaitingCounts } from "../waiting";
import { Block, PageLink } from "./block";
import type { AdminHome } from "./home";
import { pageName, type HomePage } from "./pages";

/** What a page holds, as the index prints it; `of` is there where the number alone would say something else. */
const HOLDS: Partial<Record<HomePage, (home: AdminHome) => { n: number; of?: string }>> = {
  applications: (h) => ({ n: h.counts.applications }),
  members: (h) => ({ n: h.members.approved }),
  photos: (h) => ({ n: h.counts.withoutPhoto, of: "missing" }),
  newsletter: (h) => ({ n: h.counts.newsletter }),
  neighborhoods: (h) => ({ n: h.counts.neighborhoods }),
  forms: (h) => ({ n: h.counts.forms }),
  spotlight: (h) => ({ n: h.counts.spotlights }),
};

export function Everything() {
  const home = useQuery(adminHomeQuery);
  const mailOn = useMailOn();
  const waiting: Partial<Record<HomePage, number | null>> = useWaitingCounts();
  const entry = (page: HomePage) => {
    const held = home.data && HOLDS[page]?.(home.data), waits = waiting[page] ?? 0;
    return (
      <li key={page}>
        <PageLink page={page} className="ahf-entry">
          <span className="ahf-entry__name">{pageName(page)}</span>
          {held?.of && <> <small>{held.of}</small></>}
          {waits > 0 && <> <Chip tone="pending" look="tag">{waits} waiting</Chip></>}
          {held && <> <i aria-hidden /><span className="ahf-entry__held">{held.n.toLocaleString("en-US")}</span></>}
        </PageLink>
      </li>
    );
  };
  return (
    <Block id="home-everything" title="Everything">
      {/* The pages stay when the figures don't come. */}
      <QueryGate query={home} what="the figures" wait={null}>{null}</QueryGate>
      <div className="ahf-index">
        {ADMIN_AREAS.map((area) => (
          <div key={area.label} className="ahf-area">
            <h3>{area.label}</h3>
            <ul>{[...(area.forms ? ["forms" as const] : []), ...area.sections.filter((s) => s !== "mail" || mailOn)].map(entry)}</ul>
          </div>
        ))}
      </div>
      <ul className="ahf-also">
        <li><PageLink page="activity" className="ahf-entry"><span className="ahf-entry__name">{pageName("activity")}</span> <small>Who changed what, and when</small></PageLink></li>
        <li><Link to="/admin" hash="your-profile" activeOptions={{ exact: true, includeHash: true }} className="ahf-entry"><span className="ahf-entry__name">Your profile</span> <small>Details, sign-in and notifications</small></Link></li>
      </ul>
    </Block>
  );
}
