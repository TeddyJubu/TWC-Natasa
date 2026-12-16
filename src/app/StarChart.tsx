/* The design canvas's constellation chart (docs/design-canvas/, starChart() and its star<->card handler), drawn as the
   canvas draws it: W960×H420, each neighborhood a 15px hub star on a dashed route, one spark per member placed by the
   canvas's seeded generator around her own hub (clear of its label, nearer it than any other hub, spread out), a
   minimum spanning tree of dotted ties from each hub through its sparks, the hub's name and a count under it.
   Real data only (owner's standing decision): the members are the roster's (rosterQuery; never a member in this public
   repository) and each count is theirs, nothing invented. Only a constellation not yet live draws an open seat ("Your
   star here") where a neighborhood has nobody; a live one draws just the hub. Each spark is a button that shows her
   card; what the stars mean is the band's key (Bands.tsx). Seeded with the canvas's own ids and nothing else, so it lays out the same on the server and the browser. */
import { LABEL_INK, H, W, chartOf, f, plural, sparkPath, starPath, type ChartMember, type Line } from "./star-chart";

export function StarChart({ id, name, hoods, live, members, hl, onPick, seatNote = "your star here" }: {
  id: string; name: string; hoods: string; live: boolean; members: ChartMember[];
  /** The highlighted member's id (her spark grows in her neighborhood's colour). */ hl?: string | null;
  /** A spark was clicked: show her card. */ onPick?: (id: string) => void;
  /** What an open seat's star says after its neighborhood. */ seatNote?: string;
}) {
  const { names, hubs, links, ties, onChart } = chartOf(id, hoods, live, members);
  const line = ([x1, y1, x2, y2]: Line, cls: string, key: number) => <line key={key} x1={f(x1)} y1={f(y1)} x2={f(x2)} y2={f(y2)} className={cls} />;
  return (
    <svg className="twc-starchart" viewBox={`0 0 ${W} ${H}`} role="group"
      aria-label={`${name} constellation: ${names.join(", ")}${onChart ? `, ${plural(onChart)}` : ""}`}>
      {links.map((l, i) => line(l, "sc-link", i))}
      {ties.map((l, i) => line(l, "sc-tie", i))}
      {hubs.map((h) => (
        <g key={h.name}>
          {h.pts.map((s) => {
            // --hood: her neighborhood's colour, which her highlighted spark takes (DESIGN.md's one inline-style exception).
            const style = { "--hood": h.col, ...(s.tw ? { animationDelay: `${s.delay.toFixed(2)}s` } : {}) } as React.CSSProperties;
            const d = sparkPath(+f(s.x), +f(s.y), s.r);
            if (!s.m.card) return <path key={s.m.id} d={d} className={`sc-mem${s.tw ? " sc-tw" : ""}`} style={style}><title>{`Member ${s.no}, ${s.m.hood}`}</title></path>;
            const who = `${s.m.name}${s.m.job ? ` · ${s.m.job}` : ""}, ${s.m.hood}`;
            return (
              // A button with a tap area wider than its spark; Enter or Space shows her card, as a click does.
              <g key={s.m.id} data-m={s.m.id} className="sc-pick" role="button" tabIndex={0} aria-label={`${who}: show her card`}
                onClick={() => onPick?.(s.m.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick?.(s.m.id); } }}>
                <title>{who}</title>
                <circle className="sc-hit" cx={f(s.x)} cy={f(s.y)} r={18} />
                <path d={d} className={`sc-mem sc-named${hl === s.m.id ? " is-hl" : ""}`} style={style} />
              </g>
            );
          })}
          {h.seat && <path className="sc-open" d={starPath(h.seat.x, h.seat.y, 9)}><title>{`Open seat in ${h.name}: ${seatNote}`}</title></path>}
          <path className="sc-hub" d={starPath(h.x, h.y, 15)} />
        </g>
      ))}
      {hubs.map((h) => {
        const lx = h.side === "l" ? h.x - 24 : h.side === "r" ? h.x + 24 : h.x;
        const ly = h.side === "l" || h.side === "r" ? h.y - 2 : h.side === "b" ? h.y + 34 : h.y - 36;
        const anchor = h.side === "l" ? "end" : h.side === "r" ? "start" : "middle";
        const sub = h.count ? plural(h.count) : live ? "" : "Your star here";
        return (
          <g key={h.name}>
            <text x={f(lx)} y={f(ly)} textAnchor={anchor} className="sc-name" fill={LABEL_INK[h.col] ?? h.col}>{h.name.toUpperCase().replace(/(\d)S\b/g, "$1s")}</text>
            {sub && <text x={f(lx)} y={f(ly + 14)} textAnchor={anchor} className="sc-sub">{sub}</text>}
          </g>
        );
      })}
    </svg>
  );
}
