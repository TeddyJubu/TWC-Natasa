// The join flow's three steps in one ruled row: the constellation, the plan, the application. Each shows the answer given,
// and opens in place onto the other choices: links (?area=, ?plan=), so switching works before the page's script has
// loaded and the form under it stays mounted, her answers with it.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { Disclosure } from "@/ui";
import { PLANS, isAppliedPlan, type PlanId } from "@/features/membership/plans";
import { AREAS, type Area } from "./schema";

const switchLink = "twc-inlink flex w-fit min-h-11 items-center";

export function JoinSteps({ area, plan }: { area?: Area; plan?: PlanId }) {
  const chosen = PLANS.find((p) => p.id === plan);
  const current = !area ? 1 : !plan ? 2 : 3;
  const keep = plan && { plan };
  return (
    <ol aria-label="Steps to join" className="twc-jsteps" data-answered={area || chosen ? "" : undefined}>
      <Step n={1} current={current} name="Constellation" answered={area?.id} answer={area && <b>{area.name}</b>}>
        {area && AREAS.filter((a) => a.id !== area.id).map((a) => (
          <li key={a.id}><Link to="/join" search={{ area: a.id, ...keep }} replace className={switchLink}><span className="sr-only">Switch to </span>{a.name}</Link></li>
        ))}
      </Step>
      <Step n={2} current={current} name="Plan" answered={plan} answer={chosen && <><b>{chosen.name}</b>, {chosen.price}</>}>
        {/* Before the constellation is chosen there is no form to keep: the plan is asked for again after it. */}
        {area && chosen && PLANS.filter((p) => isAppliedPlan(p.id) && p.id !== plan).map((p) => (
          <li key={p.id}><Link to="/join" search={{ area: area.id, plan: p.id }} replace className={switchLink}><span><span className="sr-only">Switch to </span>{p.name}, {p.price}</span></Link></li>
        ))}
      </Step>
      <Step n={3} current={current} name="Application" />
    </ol>
  );
}

function Step({ n, current, name, answer, answered, children }: { n: number; current: number; name: string; answer?: React.ReactNode; /** The answer's id: a new one shuts the list it was picked from. */ answered?: string; children?: React.ReactNode }) {
  const others = React.Children.toArray(children);
  const words = (
    <span className="twc-jstep">
      <span aria-hidden className="twc-jstep__n">{n}</span>
      <span className="twc-jstep__words">
        <span className="twc-jstep__name">{name}</span>
        {answer && <span className="twc-jstep__answer">{answer}</span>}
      </span>
      {others.length > 0 && <span className="twc-jstep__change">Change</span>}
    </span>
  );
  return (
    <li aria-current={n === current ? "step" : undefined} data-done={answer ? "" : undefined}>
      {others.length > 0 ? <Disclosure key={answered} look="row" label={words}><ul className="twc-jstep__others">{others}</ul></Disclosure> : words}
    </li>
  );
}
