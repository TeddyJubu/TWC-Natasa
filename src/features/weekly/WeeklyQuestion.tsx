// The weekly Lexicon question (Nataša's spec §5.3, task SYE-55) as members meet it: on the feed, one item at the top
// of "All posts" with her answer and the answers she may see; on /account, its own card. She answers in one tap (the
// admin's choices) or a short line, and may change or take back her answer until the week ends.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { askConfirm } from "@/app/layout/confirm";
import { InlineError, Letter } from "@/app/layout/app-ui";
import { cn } from "@/index";
import { linkClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { LineField } from "@/app/layout/LineField";
import { Icon } from "@/app/layout/icons";
import { errorMessage } from "@/features/account/helpers";
import { MiniStamp } from "@/features/feed/FeedPost";
import { ProfileLinks } from "@/features/feed/profile-links";
import { tabLabel } from "@/features/lexicon/prompts";
import { lockedWording } from "@/features/membership/plans";
import { LockedWording } from "@/features/membership/LockedWording";
import { useAnswerWeekly, useRemoveWeeklyAnswer, useSetWeeklyEmail, weeklyEmailQuery, weeklyQuestionQuery } from "./queries";
import { WEEKLY_LIMITS, weekLabel, type WeeklyAnswerView, type WeeklyQuestion } from "./weekly";

/** The feed's item: nothing until an admin has set this week's question; a failed read says so, with Try again. */
export function WeeklyFeedItem() {
  const query = useQuery(weeklyQuestionQuery);
  if (query.isError && !query.data) return <InlineError message="We couldn’t load this week’s question." onRetry={() => void query.refetch()} />;
  const q = query.data;
  if (!q) return null;
  return (
    <article className="air-entry" aria-labelledby="weekly-q">
      <header className="air-entry-h">
        <span aria-hidden className="air-ms"><Icon name="circle-help" /></span>
        <div className="air-entry-who">
          <p className="air-entry-name">The weekly question</p>
          <p className="air-entry-meta">{weekLabel(q.week)}</p>
        </div>
        <span className="twc-flag">This week</span>
      </header>
      <Answer q={q} headingId="weekly-q" heading="h2" />
      <Answers q={q} />
    </article>
  );
}

/** /account's card: the question and her answer, or a line saying a new one comes on Mondays. `lexicon`: the page carries Your lexicon, where she sets who sees it. */
export function WeeklySection({ lexicon = true, locked }: { lexicon?: boolean; locked?: React.ReactNode }) {
  // Before she is welcomed in, the card holds the page's locked slot (its nav link still lands here) and reads nothing.
  const q = useQuery({ ...weeklyQuestionQuery, enabled: !locked });
  if (locked) return <Letter id="weekly" title="This week’s question" subtitle="A new one every Monday, for members.">{locked}</Letter>;
  return (
    <Letter id="weekly" title="This week’s question" subtitle="A new one every Monday. Your answer shows on your profile and in the feed.">
      {q.data ? <Answer q={q.data} headingId="weekly-q-account" heading="h3" lexicon={lexicon} />
        : q.isError ? <InlineError message="We couldn’t load this week’s question." onRetry={() => void q.refetch()} />
        : q.isPending ? <p className="text-sm text-app-muted">Loading this week’s question…</p>
        : <p className="text-sm text-app-muted">No question this week. A new one comes on Mondays.</p>}
      <MondayEmail />
    </Letter>
  );
}

/** Her Monday email, only while the server sends it and she is an approved member: one native checkbox. */
export function MondayEmail() {
  const setting = useQuery(weeklyEmailQuery);
  const change = useSetWeeklyEmail();
  if (setting.isError && !setting.data) return <div className="mt-4"><InlineError message="We couldn’t load your Monday email setting." onRetry={() => void setting.refetch()} /></div>;
  if (!setting.data?.offered) return null;
  const on = change.isPending ? change.variables : setting.data.on;
  return (
    <div className="mt-4">
      <label className="air-pick flex items-center gap-2 text-[13px]/[1.5]">
        <input type="checkbox" className="air-tick" checked={on} disabled={change.isPending} onChange={(e) => { change.reset(); change.mutate(e.target.checked); }} />
        Email me on Mondays when I haven’t answered yet
      </label>
      {change.isError && <p role="alert" className="air-entry-err">{errorMessage(change.error)}</p>}
    </div>
  );
}

/** The question, her answer and how to give, change or take it back. */
function Answer({ q, headingId, heading: H, lexicon = true }: { q: WeeklyQuestion; headingId: string; heading: "h2" | "h3"; lexicon?: boolean }) {
  const answer = useAnswerWeekly();
  const [draft, setDraft] = React.useState(q.mine ?? "");
  const [editing, setEditing] = React.useState(q.mine === null);
  const fieldId = React.useId();
  const field = React.useRef<HTMLTextAreaElement>(null);
  // Change puts the field where its button was: focus follows, so a keyboard user keeps her place.
  const [focusField, setFocusField] = React.useState(false);
  React.useEffect(() => { if (focusField && editing) { field.current?.focus(); setFocusField(false); } }, [focusField, editing]);
  React.useEffect(() => { setDraft(q.mine ?? ""); setEditing(q.mine === null); }, [q.week, q.mine]);
  const send = (value: string | null) => { answer.reset(); answer.mutate({ week: q.week, answer: value, revision: q.revision }); };
  const tab = tabLabel(q.tab);

  return (
    <div className="air-weekly flex flex-col gap-3">
      <H id={headingId} className="font-serif text-[26px]/[1.15]">{q.question}</H>
      {!q.canAnswer && q.mine === null ? (
        <p className="text-[13px]/[1.5] text-app-muted"><LockedWording text={lockedWording("member", "weeklyAnswer")} /></p>
      ) : q.choices.length > 0 ? (
        <div role="group" aria-labelledby={headingId} className="flex flex-wrap gap-2">
          {q.choices.map((c) => (
            <button key={c} type="button" aria-pressed={q.mine === c} disabled={answer.isPending || (!q.canAnswer && q.mine !== c)}
              onClick={() => send(q.mine === c ? null : c)} className={cn("air-filter", ring)}>{c}</button>
          ))}
        </div>
      ) : editing ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) send(draft); }}>
          <label htmlFor={fieldId} className="sr-only">Your answer</label>
          <LineField ref={field} id={fieldId} className="min-w-0 flex-1" value={draft} maxLength={WEEKLY_LIMITS.answer}
            onValue={setDraft} placeholder="A short answer" autoComplete="off" />
          <button type="submit" disabled={answer.isPending || !draft.trim()} className={primaryButton}>{answer.isPending ? "Saving…" : "Answer"}</button>
          {q.mine !== null && <button type="button" onClick={() => { setDraft(q.mine ?? ""); setEditing(false); }} className={secondaryButton}>Cancel</button>}
        </form>
      ) : (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-lg">“{q.mine}”</span>
          {q.canAnswer && <button type="button" onClick={() => { setEditing(true); setFocusField(true); }} className={linkClass}>Change</button>}
          <button type="button" onClick={() => send(null)} disabled={answer.isPending} className={linkClass}>Take it back</button>
        </p>
      )}
      {(q.canAnswer || q.mine !== null) && <p role="status" className="text-[13px]/[1.5] text-app-muted">
        {q.mine !== null && "Answered. "}
        {q.listed ? <>
          Shown on your profile and in the feed to whoever may see the “{tab}” tab of your lexicon
          {lexicon && <> (<Link to="/account" hash="lexicon" className={linkClass}>change who</Link>)</>}.
        </> : "Only you see it: others do once your card is listed in the directory."}
      </p>}
      {answer.isError && <p role="alert" className="air-entry-err">{errorMessage(answer.error)}</p>}
    </div>
  );
}

/** Other members' answers she may see, newest first. */
function Answers({ q }: { q: WeeklyQuestion }) {
  if (!q.answers.length) return <p className="mt-3 text-[13px]/[1.5] text-app-muted">No answers you can see yet.</p>;
  return (
    <ul aria-label="Members’ answers" className="mt-4 flex flex-col gap-3">
      {q.answers.map((a) => <AnswerRow key={a.slug} week={q.week} a={a} />)}
    </ul>
  );
}

function AnswerRow({ week, a }: { week: string; a: WeeklyAnswerView }) {
  const remove = useRemoveWeeklyAnswer();
  const links = React.useContext(ProfileLinks);
  async function drop() {
    if (!(await askConfirm(`Remove ${a.name}’s answer? She can answer again this week.`, "Remove answer", true))) return;
    remove.mutate({ week, slug: a.slug });
  }
  return (
    <li className="flex items-start gap-3">
      <MiniStamp name={a.name} image={a.image} />
      <div className="min-w-0 flex-1">
        {links ? <Link to="/members/$slug" params={{ slug: a.slug }} className={cn("air-entry-name", ring)}>{a.name}</Link> : <span className="air-entry-name">{a.name}</span>}
        {a.neighborhood && <span className="air-entry-meta air-answer-meta"><span className="air-sep"> · </span>{a.neighborhood}</span>}
        <p className="air-entry-b mt-0.5">{a.answer}</p>
        {remove.isError && <p role="alert" className="air-entry-err">{errorMessage(remove.error)}</p>}
      </div>
      {a.removable && (
        <button type="button" onClick={drop} disabled={remove.isPending} aria-label={`Remove ${a.name}’s answer`} className={cn("air-icon-btn air-icon-btn--sm", ring)}>
          <Icon name="trash" className="size-4" />
        </button>
      )}
    </li>
  );
}
