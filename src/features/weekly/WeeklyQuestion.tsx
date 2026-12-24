// The weekly Lexicon question (Nataša's spec §5.3, task SYE-55) as members meet it: on the feed, one item at the top
// of "All posts" with her answer and the answers she may see; on /account, its own card. She answers in one tap (the
// admin's choices) or a short line, and may change or take back her answer until the week ends.
import * as React from "react";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { askConfirm } from "@/app/layout/confirm";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { errorMessage } from "@/features/account/helpers";
import { ProfileLinks } from "@/features/feed/profile-links";
import { tabLabel } from "@/features/lexicon/prompts";
import { lockedWording } from "@/features/membership/plans";
import { LockedWording } from "@/features/membership/LockedWording";
import { useAnswerWeekly, useRemoveWeeklyAnswer, useSetWeeklyEmail, weeklyEmailQuery, weeklyQuestionQuery } from "./queries";
import { WEEKLY_LIMITS, weekLabel, type WeeklyAnswerView, type WeeklyQuestion } from "./weekly";
import { Avatar, Button, Checkbox, FilterPills, Flag, FormAlert, Icon, IconButton, LineField, LoadError, QueryGate, Section, TextButton, TextLink } from "@/ui";

/** The feed's item: nothing until an admin has set this week's question; a failed read says so, with Try again. */
export function WeeklyFeedItem() {
  const query = useQuery(weeklyQuestionQuery);
  const answer = useAnswerWeekly();
  const [unsent, setUnsent] = React.useState("");
  if (query.isError && !query.data) return <LoadError message="We couldn’t load this week’s question." error={query.error} onRetry={() => query.refetch()} />;
  const q = query.data;
  if (!q) return answer.isError || unsent ? <Removed words={unsent || answer.variables?.answer} pressed={answer.isError} /> : null;
  return (
    <article className="air-entry" aria-labelledby="weekly-q">
      <header className="air-entry-h">
        <Avatar name=""><Icon name="circle-help" /></Avatar>
        <div className="air-entry-who">
          <p className="air-entry-name">The weekly question</p>
          <p className="air-entry-meta">{weekLabel(q.week)}</p>
        </div>
        <Flag>This week</Flag>
      </header>
      <Answer q={q} answer={answer} onUnsent={setUnsent} headingId="weekly-q" heading="h2" />
      <Answers q={q} />
    </article>
  );
}

/** The question was removed while she wrote or sent her answer: said where it was, so her words never just vanish. */
function Removed({ words, pressed }: { words?: string | null; pressed: boolean }) {
  const box = React.useRef<HTMLDivElement>(null);
  // Focus comes here when it was in what has gone, never from somewhere else on the page.
  React.useEffect(() => { if (pressed || document.activeElement === document.body) box.current?.focus(); }, [pressed]);
  return (
    <div ref={box} tabIndex={-1} className="outline-none">
      <FormAlert className="wrap-anywhere">That question is no longer open{words ? <>, so your answer wasn’t saved. You wrote: “{words}”</> : "."}</FormAlert>
    </div>
  );
}

/** /account's card: the question and her answer, or a line saying a new one comes on Mondays. `adminOnly`: an admin with no membership, whose answer only she sees. */
export function WeeklySection({ adminOnly = false, locked }: { adminOnly?: boolean; locked?: React.ReactNode }) {
  // Before she is welcomed in, the card holds the page's locked slot (its nav link still lands here) and reads nothing.
  // Only ever turns the read off: unlocked, the client's own default stands (the workbench's is off, so a demo never reads).
  const answer = useAnswerWeekly();
  const [unsent, setUnsent] = React.useState("");
  const q = useQuery({ ...weeklyQuestionQuery, ...(locked ? { enabled: false } : {}) });
  if (locked) return <Section id="weekly" look="stone" eyebrow="Every Monday" title="This week’s question" subtitle="For members.">{locked}</Section>;
  return (
    <Section id="weekly" look="stone" eyebrow="Every Monday" title="This week’s question" subtitle={adminOnly ? "This account isn’t in the directory, so only you see your answer." : "Your answer shows on your profile and in the feed."}>
      <QueryGate query={q} what="this week’s question">
        {(question) => question ? <Answer q={question} answer={answer} onUnsent={setUnsent} headingId="weekly-q-account" heading="h4" adminOnly={adminOnly} />
          : answer.isError || unsent ? <Removed words={unsent || answer.variables?.answer} pressed={answer.isError} />
          : <p className="me-slip">No question this week. A new one comes on Mondays.</p>}
      </QueryGate>
      <MondayEmail />
    </Section>
  );
}

/** Her Monday email, only while the server sends it and she is an approved member: one native checkbox. */
export function MondayEmail() {
  const setting = useQuery(weeklyEmailQuery);
  const change = useSetWeeklyEmail();
  if (setting.isError && !setting.data) return <div className="mt-4"><LoadError message="We couldn’t load your Monday email setting." error={setting.error} onRetry={() => setting.refetch()} /></div>;
  if (!setting.data?.offered) return null;
  const on = change.isPending ? change.variables : setting.data.on;
  return (
    <div className="mt-4 grid gap-2">
      <Checkbox compact label="Email me on Mondays when I haven’t answered yet" checked={on} aria-busy={change.isPending || undefined}
        onChange={(e) => { if (change.isPending) return; change.reset(); change.mutate(e.target.checked); }} />
      {change.isError && <FormAlert>{errorMessage(change.error)}</FormAlert>}
    </div>
  );
}

const TAPPED = "This question is now answered with one of the choices above";

/** The question, her answer and how to give, change or take it back. */
function Answer({ q, answer, onUnsent, headingId, heading: H, adminOnly = false }: { q: WeeklyQuestion; answer: ReturnType<typeof useAnswerWeekly>; /** Words she has typed and not saved. */ onUnsent: (words: string) => void; headingId: string; heading: "h2" | "h4"; adminOnly?: boolean }) {
  const [draft, setDraft] = React.useState(q.mine ?? "");
  const [editing, setEditing] = React.useState(q.mine === null);
  const fieldId = React.useId();
  const field = React.useRef<HTMLTextAreaElement>(null);
  // Change puts the field where its button was: focus follows, so a keyboard user keeps her place.
  const [focusField, setFocusField] = React.useState(false);
  React.useEffect(() => { if (focusField && editing) { field.current?.focus(); setFocusField(false); } }, [focusField, editing]);
  const unsent = editing && draft.trim() !== (q.mine ?? "") ? draft.trim() : "";
  // The wording she began writing to: a question reworded since is refused once, so she sees the new one before her words go under it.
  const begun = React.useRef<string | undefined>(undefined);
  // Next week's question took this one's place while she wrote: her words are shown back, never dropped or moved to it.
  const [lost, setLost] = React.useState("");
  const [why, setWhy] = React.useState("");
  const week = React.useRef(q.week);
  React.useEffect(() => {
    if (week.current !== q.week) { setLost(unsent); setWhy("This is a new week’s question"); }
    week.current = q.week;
    begun.current = undefined;
    setDraft(q.mine ?? "");
    setEditing(q.mine === null);
  }, [q.week, q.mine]); // eslint-disable-line react-hooks/exhaustive-deps
  // The same week's question now takes one tap: there is no field left for the words she was writing. If it is written
  // again, they go back where they were.
  const oneTap = q.choices.length > 0;
  React.useEffect(() => {
    if (!oneTap && lost && why === TAPPED) { setDraft(lost); setLost(""); return; }
    if (!oneTap || !unsent) return;
    setLost(unsent);
    setWhy(TAPPED);
    setDraft(q.mine ?? "");
  }, [oneTap]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { onUnsent(unsent); }, [unsent, onUnsent]);
  // The form gives way to her answer, and back: focus goes to what took its place (MEM-1).
  const land = useFocusLanding();
  const box = React.useRef<HTMLDivElement>(null);
  const stay = () => land(() => box.current?.querySelector<HTMLElement>("textarea, button") ?? box.current);
  const send = (value: string | null) => { if (answer.isPending) return; stay(); answer.reset(); setLost("");
    const revision = (value !== null && unsent && begun.current) || q.revision;
    answer.mutate({ week: q.week, answer: value, revision }, { onError: () => { begun.current = undefined; } });
  };
  const tab = tabLabel(q.tab);

  return (
    <div ref={box} tabIndex={-1} className="air-weekly flex flex-col gap-3 outline-none">
      <H id={headingId} className="font-serif text-[26px]/[1.15]">{q.question}</H>
      {!q.canAnswer && q.mine === null ? (
        <p className="text-[13px]/[1.5] text-app-muted"><LockedWording text={lockedWording("member", "weeklyAnswer")} /></p>
      ) : oneTap ? (
        <FilterPills labelledBy={headingId} size="sm" value={q.mine ?? undefined} onChange={(c) => send(q.mine === c ? null : c ?? null)}
          options={q.choices.map((c) => ({ value: c, label: c, disabled: !q.canAnswer && q.mine !== c }))} />
      ) : editing ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim() && !answer.isPending) send(draft); }}>
          <LineField ref={field} id={fieldId} aria-label="Your answer" className="min-w-0 flex-1" value={draft} maxLength={WEEKLY_LIMITS.answer}
            onValue={(v) => { if (!unsent) begun.current = q.revision; setDraft(v); }} placeholder="A short answer" autoComplete="off" />
          <Button type="submit" size="compact" disabled={!draft.trim()} busy={answer.isPending} busyLabel="Saving…">Answer</Button>
          {q.mine !== null && <Button variant="outline" size="compact" onClick={() => { stay(); setDraft(q.mine ?? ""); setEditing(false); }} disabled={answer.isPending}>Cancel</Button>}
        </form>
      ) : (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-lg wrap-anywhere">“{q.mine}”</span>
          {q.canAnswer && <TextButton className="text-sm" onClick={() => { setEditing(true); setFocusField(true); }}>Change</TextButton>}
          <TextButton className="text-sm" onClick={() => send(null)} aria-disabled={answer.isPending || undefined}>{answer.isPending ? "Taking it back…" : "Take it back"}</TextButton>
        </p>
      )}
      {(q.canAnswer || q.mine !== null) && <p role="status" className="text-[13px]/[1.5] text-app-muted">
        {q.mine !== null && "Answered. "}
        {q.listed ? <>
          Shown on your profile and in the feed to whoever may see the “{tab}” tab of your lexicon
          {" "}(<TextLink to="/account" hash="lexicon">change who</TextLink>).
        </> : !adminOnly && "Only you see it: others do once your card is listed in the directory."}
      </p>}
      {lost && <FormAlert className="wrap-anywhere">{why}, so the answer you were writing wasn’t saved. You wrote: “{lost}”</FormAlert>}
      {answer.isError && <FormAlert>{errorMessage(answer.error)}</FormAlert>}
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
      <Avatar name={a.name} src={a.image} />
      <div className="min-w-0 flex-1">
        {links ? <Link to="/members/$slug" params={{ slug: a.slug }} className={cn("air-entry-name", ring)}>{a.name}</Link> : <span className="air-entry-name">{a.name}</span>}
        {a.area && <span className="air-entry-meta air-answer-meta"><span className="air-sep"> · </span>{a.area}</span>}
        <p className="air-entry-b mt-0.5">{a.answer}</p>
        {remove.isError && <FormAlert className="mt-2">{errorMessage(remove.error)}</FormAlert>}
      </div>
      {a.removable && (
        <IconButton look="plain" label={`Remove ${a.name}’s answer`} onClick={drop} disabled={remove.isPending}>
          <Icon name="trash" className="size-4" />
        </IconButton>
      )}
    </li>
  );
}
