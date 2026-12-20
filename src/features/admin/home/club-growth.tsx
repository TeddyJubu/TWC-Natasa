// The club's growth over twelve months: today's number, the line of the total with each month's joiners under it, and
// one month read at a time, by pointer, by the arrow keys or with the two arrows a phone gets. Look: club.css.
import * as React from "react";
import { cn } from "@/index";
import { ArrowButton } from "@/ui";
import { footLabels, growthChart, monthAt } from "./club-scale";
import { members, monthName, number } from "./club-words";
import type { GrowthMonth, HomeMembers } from "./home";

const pct = (n: number) => `${n}%`;

export function Growth({ approved, joined30, growth }: Pick<HomeMembers, "approved" | "joined30" | "growth">) {
  const [picked, setPicked] = React.useState<number | null>(null);
  // Said aloud only after an arrow button: on the chart itself the slider’s own value says it. Never a `status`: Home has one, what waits.
  const [said, setSaid] = React.useState(false);
  const last = growth.length - 1, at = picked ?? last, month = growth[at]!;
  const name = `${monthName(month.month, "long")} ${month.month.slice(0, 4)}${at === last ? ", so far" : ""}`;
  const words = `${members(month.total)}, ${month.joined ? `${number(month.joined)} joined` : "nobody joined"}`;
  const read = (to: number, aloud = false) => { setPicked(Math.min(last, Math.max(0, to))); setSaid(aloud); };

  return (
    <div className="ahc-growth">
      <div className="ahc-top">
        <p className="ahc-today">
          <b>{number(approved)}</b>
          <span><span>{approved === 1 ? "member" : "members"}</span> <small>{joined30 ? `${number(joined30)} joined in the last 30 days` : "Nobody joined in the last 30 days"}</small></span>
        </p>
        {approved > 0 && (
          <div className="ahc-read">
            <ArrowButton dir="prev" label="The month before" end={at === 0} onClick={() => read(at - 1, true)} className="ahc-step" />
            <p><b>{name}</b> <span>{words}</span></p>
            <ArrowButton dir="next" label="The month after" end={at === last} onClick={() => read(at + 1, true)} className="ahc-step" />
            <span aria-live="polite" className="sr-only">{said ? `${name}: ${words}` : ""}</span>
          </div>
        )}
      </div>
      {approved > 0
        ? <Chart growth={growth} at={at} value={`${name}: ${words}`} onRead={read} onLeave={() => setPicked(null)} />
        : <p className="ahc-quiet">The chart starts with the first member.</p>}
      <p className="ahc-quiet">This counts today’s members by the date each one joined, so people who have left are not in it.</p>
    </div>
  );
}

function Chart({ growth, at, value, onRead, onLeave }: { growth: GrowthMonth[]; at: number; value: string; onRead: (at: number) => void; onLeave: () => void }) {
  const plot = React.useRef<SVGSVGElement>(null);
  const { ticks, points, line } = growthChart(growth);
  const last = points.length - 1, here = points[at]!, end = points[last]!;
  const point = (e: React.PointerEvent) => {
    const box = plot.current!.getBoundingClientRect();
    if (box.width) onRead(monthAt((e.clientX - box.left) / box.width, growth.length));
  };
  const key = (e: React.KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onRead(to);
  };
  return (
    <div className="ahc-chart">
      <div role="slider" tabIndex={0} aria-label="Read a month" aria-valuemin={1} aria-valuemax={growth.length} aria-valuenow={at + 1} aria-valuetext={value}
        className="ahc-grid" onKeyDown={key} onPointerDown={point} onPointerMove={point} onPointerLeave={(e) => { if (e.pointerType === "mouse") onLeave(); }}>
        <svg className="ahc-axis" aria-hidden="true">
          {ticks.map((t) => <text key={t.value} x="100%" y={pct(t.y)} dy="4" textAnchor="end">{number(t.value)}</text>)}
        </svg>
        <svg ref={plot} className="ahc-plot" aria-hidden="true">
          {ticks.map((t) => <line key={t.value} x1="0" x2="100%" y1={pct(t.y)} y2={pct(t.y)} className={cn("ahc-guide", !t.value && "ahc-guide--zero")} />)}
          {at !== last && <line x1={pct(here.x)} x2={pct(here.x)} y1="0" y2="100%" className="ahc-at" />}
          <svg viewBox="0 0 100 100" width="100%" height="100%" preserveAspectRatio="none" overflow="visible">
            <path d={line} vectorEffect="non-scaling-stroke" className="ahc-line" />
          </svg>
          <circle cx={pct(end.x)} cy={pct(end.y)} r="5" className="ahc-dot" />
          <text x="100%" y={pct(end.y)} dy="-13" textAnchor="end" className="ahc-last">{number(growth[last]!.total)}</text>
          {at !== last && <circle cx={pct(here.x)} cy={pct(here.y)} r="5" className="ahc-dot ahc-dot--at" />}
        </svg>
        <p className="ahc-barhead" aria-hidden="true">Joined each month</p>
        <svg className="ahc-bars" aria-hidden="true">
          {points.map((p, i) => (
            <g key={growth[i]!.month} data-at={i === at || undefined}>
              {p.height > 0 && <rect x={pct(p.x - 2.4)} width="4.8%" y={pct(100 - p.height * 0.64)} height={pct(p.height * 0.64)} />}
              <text x={pct(p.x)} y={pct(100 - p.height * 0.64)} dy="-5" textAnchor="middle">{number(growth[i]!.joined)}</text>
            </g>
          ))}
        </svg>
        {[1, 3].map((every) => (
          <svg key={every} className={cn("ahc-foot", every === 1 ? "ahc-foot--all" : "ahc-foot--few")} aria-hidden="true">
            {footLabels(growth, every).map((l) => (
              <text key={l.month} x={pct(points[l.at]!.x)} y="16" textAnchor="middle" data-at={l.at === at || undefined}>
                {monthName(l.month, "short")}{l.year && <tspan x={pct(points[l.at]!.x)} dy="16">{l.year}</tspan>}
              </text>
            ))}
          </svg>
        ))}
      </div>
      <div className="sr-only">
        <table>
          <caption>Members by month, the last twelve months</caption>
          <thead><tr><th scope="col">Month</th><th scope="col">Members</th><th scope="col">Joined</th></tr></thead>
          <tbody>{growth.map((g) => <tr key={g.month}><th scope="row">{monthName(g.month, "long")} {g.month.slice(0, 4)}</th><td>{number(g.total)}</td><td>{number(g.joined)}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
