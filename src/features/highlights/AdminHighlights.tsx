// /admin/highlights: the Monday Highlights picker (Tiers §2, Lexicon §6; task SYE-84). An admin picks one member for
// this Monday or a later one from those who may be picked (a listed Member or Business member with a full star),
// Business ones overdue their yearly spotlight first, and copies the facts she stored. The site sends nothing; the
// week's pick marks her card in the members' directory, and where else the highlight runs is decided outside it.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { CopyButton, Disclosure, Field, FormAlert, LoadError, Loading, Select, TextButton } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { Card, Chip } from "@/app/layout/app-ui";
import { cn } from "@/index";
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
    clear.mutate({ week: chosen, member: pick.memberId });
  }
  return (
    <Card id="highlights" title="Monday Highlights" subtitle="Pick who is highlighted each Monday. That week her card in the members’ directory says “Featured this week”. Nothing is sent.">
      {data.isError ? <LoadError message={errorMessage(data.error)} error={data.error} onRetry={() => data.refetch()} />
        : !h ? <Loading className="px-3.5 py-3.5">Loading Monday Highlights…</Loading>
        : (
          <>
            <div className="flex flex-wrap items-end gap-4 px-3.5 py-3.5 max-sm:gap-y-1 max-sm:pb-1">
              <Field id="highlight-week" label="Monday">
                <Select value={chosen} onValueChange={setWeek}>
                  {mondays.map((m) => <option key={m} value={m}>{weekLabel(m)}{m === current ? " (this week)" : ""}</option>)}
                </Select>
              </Field>
              <p className="min-h-11 content-center" aria-live="polite">
                {pick ? <>Picked: <span className="font-medium">{pick.name}</span></> : <span className={meta}>No one picked yet.</span>}
              </p>
              {pick && <TextButton onClick={() => { void takeBack(); }} disabled={clear.isPending} className="inline-flex min-h-11 items-center">Take back</TextButton>}
            </div>
            {pick?.unlisted && <p role="status" className="mx-3.5 text-sm text-danger">{pick.name} is no longer listed in the directory on a plan that can be picked, so no card says “Featured this week”. Pick someone else, or take it back.</p>}
            {clear.isError && <FormAlert className="mx-3.5">{errorMessage(clear.error)}</FormAlert>}
            {/* One child of the card, so its rule comes after the words, not between them. */}
            <div className="px-3.5 pt-3.5 pb-3">
              <h3 className="font-medium">Who can be picked</h3>
              <p className={meta}>Listed Member and Business members with a full star. Business members are owed one a year; overdue ones come first.</p>
            </div>
            {h.candidates.length === 0
              ? <p className={cn(meta, "px-3.5 py-3")}>No one has a full star yet.</p>
              : h.candidates.map((c) => <CandidateRow key={c.id} c={c} current={h.current} week={chosen} was={pick?.memberId ?? null} />)}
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

function CandidateRow({ c, current, week, was }: { c: HighlightCandidate; current: string; week: string; was: string | null }) {
  const picked = was === c.id;
  const pick = usePickHighlight();
  const text = factsText(c.facts);
  return (
    <div className="flex flex-col gap-1.5 px-3.5 py-3.5 max-sm:gap-0.5 max-sm:pb-2">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{c.name}</span>
        <span className={meta}>{TIER[c.tier] ?? c.tier} · {c.lastPicked ? `${c.lastPicked > current ? "picked for" : "last picked"} ${on(c.lastPicked)}` : "never picked"}</span>
        {c.overdue && <Chip tone="pending">Overdue</Chip>}
        {picked && <Chip tone="ok">Picked</Chip>}
      </p>
      {/* On phones her facts and the pick share a line; opened, her facts take the whole width. */}
      <div className="flex flex-wrap gap-x-6 sm:contents">
        <Disclosure look="line" label="Her facts" className="open:basis-full" summaryClassName="inline-flex min-h-11 items-center">
          <dl className="grid gap-1 py-2 text-sm max-sm:gap-2.5">
            {[["Name", c.facts.name], ["Work", [c.facts.role, c.facts.business].filter(Boolean).join(", ")], ["Where", [c.facts.neighborhood, c.facts.constellation].filter(Boolean).join(" · ")],
              ["Website", c.facts.website], ["Currently", c.facts.currently], ["Profile", c.facts.profileUrl]].filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex gap-2"><dt className="w-24 shrink-0 text-app-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
            ))}
            {c.facts.answers.map((a) => (
              <div key={a.label} className="flex gap-2"><dt className="w-24 shrink-0 text-app-muted">{a.label}</dt><dd className="min-w-0 break-words">{a.text} <span className={meta}>(seen by {VIS[a.visibility] ?? a.visibility})</span></dd></div>
            ))}
          </dl>
          <CopyButton value={text}>Copy her facts</CopyButton>
        </Disclosure>
        {!picked && (
          <p>
            <TextButton onClick={() => pick.mutate({ week, member: c.id, was })} disabled={pick.isPending} aria-label={`Pick ${c.name} for ${on(week)}`}
              className="inline-flex min-h-11 items-center">Pick for {on(week)}</TextButton>
          </p>
        )}
      </div>
      {pick.isError && <FormAlert>{errorMessage(pick.error)}</FormAlert>}
    </div>
  );
}
