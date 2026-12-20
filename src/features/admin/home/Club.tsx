// The club: how it has grown, where its members are, its plans, its founding seats and its payments. One spread: the
// growth chart (club-growth.tsx) with the constellations beside it, and three ruled columns under them. Look: club.css.
import { useQuery } from "@tanstack/react-query";
import { QueryGate } from "@/ui";
import { COHORT_SEATS } from "@/features/billing/plans";
import { conName, type ConId } from "@/features/directory/constellations";
import { adminHomeQuery } from "../queries";
import { Block, Line, PageLink } from "./block";
import { Growth } from "./club-growth";
import { dollars, number } from "./club-words";
import type { HomeMembers, HomePayments } from "./home";

export function Club() {
  const home = useQuery(adminHomeQuery);
  return (
    <Block id="home-club" title="The club" more={{ page: "members", label: "All members" }}>
      <QueryGate query={home} what="the club’s figures" rows={8}>
        {({ members: m, payments }) => (
          <div className="ahc">
            <div className="ahc-spread">
              <Growth approved={m.approved} joined30={m.joined30} growth={m.growth} />
              <Where constellations={m.constellations} elsewhere={m.elsewhere} />
              <Plans tiers={m.tiers} />
              <Founding founding={m.founding} />
              <Payments payments={payments} />
            </div>
            {m.notSignedUp > 0 && (
              <p className="ahc-file">
                <PageLink page="members" className="twc-hit">{number(m.notSignedUp)} {m.notSignedUp === 1 ? "person" : "people"} on file from the old site {m.notSignedUp === 1 ? "has" : "have"} not signed up yet</PageLink>
              </p>
            )}
          </div>
        )}
      </QueryGate>
    </Block>
  );
}

function Where({ constellations, elsewhere }: Pick<HomeMembers, "constellations" | "elsewhere">) {
  const most = Math.max(1, elsewhere, ...constellations.map((c) => c.members));
  const row = (name: string, n: number, con?: ConId) => (
    <li key={name} data-con={con}>
      <PageLink page="members" className="ahc-con">
        <span>{name}</span>
        <b>{number(n)}<span className="sr-only"> {n === 1 ? "member" : "members"}</span></b>
        <svg aria-hidden="true">{n > 0 && <rect width={`${(n / most) * 100}%`} height="100%" />}</svg>
      </PageLink>
    </li>
  );
  return (
    <div className="ahc-where">
      <h3>Where members are</h3>
      <ul>{constellations.map((c) => row(conName(c.id), c.members, c.id))}{row("Elsewhere", elsewhere)}</ul>
    </div>
  );
}

const PLANS = [["guest", "Guest"], ["member", "Member"], ["business", "Business"], ["nonprofit", "Nonprofit"]] as const;

/** One bar, the whole club, cut into its four plans; the list under it is the bar's key. */
function Plans({ tiers }: Pick<HomeMembers, "tiers">) {
  const all = PLANS.reduce((sum, [id]) => sum + tiers[id], 0);
  let before = 0;
  return (
    <div className="ahc-plans">
      <h3>Plans</h3>
      <svg className="ahc-whole" aria-hidden="true">
        {all > 0 && PLANS.map(([id]) => {
          const x = before;
          before += (tiers[id] / all) * 100;
          return tiers[id] > 0 && <rect key={id} data-plan={id} x={`${x}%`} width={`${(tiers[id] / all) * 100}%`} height="100%" />;
        })}
      </svg>
      <ul>
        {PLANS.map(([id, name]) => (
          <li key={id}><svg aria-hidden="true"><rect data-plan={id} width="100%" height="100%" /></svg><span>{name}</span><b>{number(tiers[id])}</b></li>
        ))}
      </ul>
    </div>
  );
}

const COHORTS = [["nb50", "nb", "North Brooklyn’s founding 50"], ["wq12", "wq", "Western Queens’ first 12"]] as const;

function Founding({ founding }: Pick<HomeMembers, "founding">) {
  return (
    <div className="ahc-founding">
      <h3>Founding seats</h3>
      {COHORTS.map(([id, con, name]) => {
        const seats = COHORT_SEATS[id], taken = founding[id];
        return (
          <div key={id} data-con={con} className="ahc-cohort">
            <p><span>{name}</span> <b>{taken >= seats ? "Full, " : ""}{taken} of {seats}</b></p>
            <div className="ahc-seats" aria-hidden="true">{Array.from({ length: seats }, (_, i) => <i key={i} data-taken={i < taken || undefined} />)}</div>
          </div>
        );
      })}
    </div>
  );
}

function Payments({ payments: p }: { payments: HomePayments }) {
  return (
    <div className="ahc-payments">
      <h3>Payments</h3>
      {p.on ? (
        <ul className="ah-lines">
          <Line label="Running subscriptions" value={number(p.live)} />
          <Line label="Received in the last 30 days" value={dollars(p.received30Cents)} />
          <Line label="Renewals in the next 30 days" value={number(p.renewals30)} />
          <Line label="Failed and being tried again" value={number(p.pastDue)} tone={p.pastDue > 0 ? "warn" : undefined} />
        </ul>
      ) : <p className="ahc-quiet">Membership payments are not switched on yet.</p>}
    </div>
  );
}
