// /admin/highlights: the Monday Highlights picker (Tiers §2, Lexicon §6; task SYE-84). An admin picks one member for
// this Monday or a later one from those who may be picked (a listed Member or Business member with a full star),
// Business ones overdue their yearly spotlight first, and copies the facts she stored. The site sends nothing and shows
// nothing: where the highlight runs and in what words is decided outside it.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { askConfirm } from "@/app/layout/confirm";
import { Card, Chip, InlineError } from "@/app/layout/app-ui";
import { cn, SelectControl } from "@/index";
import { fieldClass, linkClass, secondaryButton } from "@/app/layout/app-classes";
import { errorMessage } from "@/features/account/helpers";
import { addWeeks, weekLabel } from "@/features/weekly/weekly";
import { factsText } from "./highlights";
import { adminHighlightsQuery, useClearHighlight, usePickHighlight, type HighlightCandidate } from "./queries";

const meta = "text-[13px]/[1.5] text-app-muted";
/** How many Mondays ahead the picker offers. */
const AHEAD = 8;
const TIER: Record<string, string> = { member: "Member", business: "Business", nonprofit: "Nonprofit" };
const VIS: Record<string, string> = { everyone: "anyone", members: "members", constellation: "her constellation", hidden: "only her" };
const on = (week: string) => weekLabel(week).replace(/^Week of /, "");

export function HighlightsPanel() {
  const data = useQuery(adminHighlightsQuery);
  const [week, setWeek] = React.useState<string | null>(null);
  const h = data.data;
  const current = h?.current;
  const chosen = week ?? current ?? "";
  const mondays = current ? Array.from({ length: AHEAD + 1 }, (_, i) => addWeeks(current, i)) : [];
  const pick = h?.picks.find((p) => p.week === chosen);
  const clear = useClearHighlight();
  async function takeBack() {
    if (!pick || !(await askConfirm(`Take back ${pick.name}’s pick for ${on(chosen)}?`, "Take back", true))) return;
    clear.mutate({ week: chosen });
  }
  return (
    <Card id="highlights" title="Monday Highlights" subtitle="Pick who is highlighted each Monday. The site records the pick only: it sends nothing and shows nothing.">
      {data.isError ? <InlineError message={errorMessage(data.error)} onRetry={() => void data.refetch()} />
        : !h ? <p className={meta}>Loading Monday Highlights…</p>
        : (
          <>
            <div className="flex flex-wrap items-end gap-4 px-3.5 py-3.5 max-sm:gap-y-1 max-sm:pb-1">
              <div className="grid gap-1.5">
                <span id="highlight-week" className="air-lbl">Monday</span>
                <SelectControl aria-labelledby="highlight-week" value={chosen} onValueChange={setWeek} className={fieldClass}>
                  {mondays.map((m) => <option key={m} value={m}>{weekLabel(m)}{m === current ? " (this week)" : ""}</option>)}
                </SelectControl>
              </div>
              <p className="min-h-11 content-center" aria-live="polite">
                {pick ? <>Picked: <span className="font-medium">{pick.name}</span></> : <span className={meta}>No one picked yet.</span>}
              </p>
              {pick && <button type="button" onClick={takeBack} disabled={clear.isPending} className={cn(linkClass, "inline-flex min-h-11 items-center")}>Take back</button>}
            </div>
            {clear.isError && <p role="alert" className="px-3.5 text-sm">{errorMessage(clear.error)}</p>}
            {/* One child of the card, so its rule comes after the words, not between them. */}
            <div className="px-3.5 pt-3.5 pb-3">
              <h3 className="font-medium">Who can be picked</h3>
              <p className={meta}>Listed Member and Business members with a full star. Business members are owed one a year; overdue ones come first.</p>
            </div>
            {h.candidates.length === 0
              ? <p className={cn(meta, "px-3.5 py-3")}>No one has a full star yet.</p>
              : h.candidates.map((c) => <CandidateRow key={c.id} c={c} week={chosen} picked={pick?.memberId === c.id} />)}
            {h.picks.length > 0 && (
              <div className="px-3.5 py-3.5">
                <h3 className="font-medium">Picks</h3>
                <ul>
                  {h.picks.map((p) => <li key={p.week} className={meta}>{weekLabel(p.week)}: <span className="text-ink">{p.name}</span></li>)}
                </ul>
              </div>
            )}
          </>
        )}
    </Card>
  );
}

function CandidateRow({ c, week, picked }: { c: HighlightCandidate; week: string; picked: boolean }) {
  const pick = usePickHighlight();
  const [copied, setCopied] = React.useState(false);
  const text = factsText(c.facts);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
  }
  return (
    <div className="flex flex-col gap-1.5 px-3.5 py-3.5 max-sm:gap-0.5 max-sm:pb-2">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{c.name}</span>
        <span className={meta}>{TIER[c.tier] ?? c.tier} · {c.lastPicked ? `last picked ${on(c.lastPicked)}` : "never picked"}</span>
        {c.overdue && <Chip tone="pending">Overdue</Chip>}
        {picked && <Chip tone="ok">Picked</Chip>}
      </p>
      {/* On phones her facts and the pick share a line; opened, her facts take the whole width. */}
      <div className="flex flex-wrap gap-x-6 sm:contents">
        <details className="open:basis-full">
          <summary className={cn(linkClass, "inline-flex min-h-11 cursor-pointer items-center")}>Her facts</summary>
          <dl className="grid gap-1 py-2 text-sm max-sm:gap-2.5">
            {[["Name", c.facts.name], ["Work", [c.facts.role, c.facts.business].filter(Boolean).join(", ")], ["Where", [c.facts.neighborhood, c.facts.constellation].filter(Boolean).join(" · ")],
              ["Website", c.facts.website], ["Currently", c.facts.currently], ["Profile", c.facts.profileUrl]].filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex gap-2"><dt className="w-24 shrink-0 text-app-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
            ))}
            {c.facts.answers.map((a) => (
              <div key={a.label} className="flex gap-2"><dt className="w-24 shrink-0 text-app-muted">{a.label}</dt><dd className="min-w-0 break-words">{a.text} <span className={meta}>(seen by {VIS[a.visibility] ?? a.visibility})</span></dd></div>
            ))}
          </dl>
          <button type="button" onClick={() => void copy()} className={secondaryButton}>{copied ? "Copied" : "Copy her facts"}</button>
        </details>
        {!picked && (
          <p>
            <button type="button" onClick={() => pick.mutate({ week, member: c.id })} disabled={pick.isPending} aria-label={`Pick ${c.name} for ${on(week)}`}
              className={cn(linkClass, "inline-flex min-h-11 items-center")}>Pick for {on(week)}</button>
          </p>
        )}
      </div>
      {pick.isError && <p role="alert" className="text-sm">{errorMessage(pick.error)}</p>}
    </div>
  );
}
