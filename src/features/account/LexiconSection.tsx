// "Your lexicon" on /account (Nataša's spec §3, §4, §6, §9; owner's design, 2026-12-19): the five points of her star as
// five cards, each a page with its questions, how many light it and who sees it, then the pages that don't count toward
// the star. A question is typed in its row, no button to open first (owner's request, 2026-12-21: "type in place"), and
// the row saves itself when she leaves it; the Save bar stays for what is still waiting (a tab's visibility, a card pick).
// One draft for all of them; Save sends only what changed. What anyone else reads
// of it is the server's to decide (lexicon.server.ts).
import * as React from "react";
import { flushSync } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Chapter, Checkbox, FilterPills, LineField, QueryGate, RuledHeading, SaveBar, Select, TextButton } from "@/ui";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { useFocusLanding } from "@/app/layout/focus-landing";
import type { Profile } from "@/features/members/queries";
import { eventsQuery, plansQuery } from "@/features/events/queries";
import { eventWhen } from "@/features/events/format";
import { placeName } from "@/app/canvas/program";
import { ownLexiconQuery, useSaveLexicon } from "@/features/lexicon/queries";
import {
  CHOICES, LIMITS, PROMPTS, tabLabel,
  type AnswerValue, type Choice, type LexiconPatch, type OwnLexicon, type PromptId, type StarPoint, type TabId, type Visibility,
} from "@/features/lexicon/prompts";
import { HelpMeWrite } from "@/features/lexicon-ai/HelpMeWrite";
import { isHelpPrompt } from "@/features/lexicon-ai/help";
import { helperStateQuery } from "@/features/lexicon-ai/queries";
import { errorMessage } from "./helpers";
import { filled, lexiconChanges, rebaseDraft, type Draft } from "./lexicon-draft";
import { offered, seenBy } from "./lexicon-words";
import { Dots, Mark } from "./PointPanel";
import { conOf } from "@/features/directory/people";
import { MiniStar } from "./ProfileStar";
import { PromptField } from "./PromptField";
import { POINT_LABEL, POINT_ORDER, coverOf, pointNumber, progressOf, promptsOf, type CoverPart } from "./star-points";

const FORM = "account-lexicon";
const fid = (key: string) => `lexicon-${key}`;
/** A row she can open: a question of the catalogue, or the card's Currently line. */
type RowKey = PromptId | "currently";

const FUN: readonly PromptId[] = ["best_advice", "want_to_learn", "hidden_talent", "recharge"];
const SOCIALS: readonly PromptId[] = ["instagram", "linkedin"];
/** What lights each point, under its dots. */
const RULE: Record<StarPoint, string> = {
  cover: "All four light it", story: `Any 3 of ${promptsOf("story").length} light it`, business: "What you do + a project or promotion",
  looking: "What you’re looking for lights it", favorites: `Any 3 of ${promptsOf("favorites").length} light it`,
};

/**
 * Where focus lands when Save or Discard takes the bar's buttons away (ACC-07): the first question she changed, in the
 * page's order, on its row's own button (the rows close with the save), else the lexicon's heading; never the page's body.
 */
function changedFieldLanding(changes: LexiconPatch, picks: PromptId[]): () => HTMLElement | null {
  const ids = [
    ...(changes.currently === undefined ? [] : [fid("currently")]),
    ...[...Object.keys(changes.answers ?? {}), ...picks].map(fid),
    ...Object.keys(changes.visibility ?? {}).map((t) => fid(`vis-${t}`)),
  ];
  return () => {
    const found = ids.map((id) => document.getElementById(id)).map((el) => (el?.matches("button, input, textarea") ? el : el?.querySelector<HTMLElement>("button, input, textarea")))
      .filter((el): el is HTMLElement => !!el && !(el as HTMLButtonElement).disabled)
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    if (found[0]) return found[0];
    const heading = document.querySelector<HTMLElement>("#lexicon h2");
    if (heading && !heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    return heading;
  };
}

type Shared = {
  userId: string; profile: Profile; avatar?: string; adminOnly: boolean;
  /** The point open in the panel at the top of the page: its card has the cobalt edge. */
  point?: StarPoint;
  /** What she has just answered beside her star: newer than an edit of the same question here. */
  given?: LexiconPatch;
  /** Add, for a part of the cover: its headshot, or a field of her Directory card. */
  onCover: (part: CoverPart) => void;
  /** This week's question, the last of the extra pages. */
  children?: React.ReactNode;
};

/** `adminOnly`: an admin with no membership, whose page nobody can open, so nothing here says who sees a tab or what shows on a card. */
export function LexiconSection({ adminOnly = false, children, ...rest }: Omit<Shared, "adminOnly"> & { adminOnly?: boolean }) {
  const state = useQuery(ownLexiconQuery(rest.userId));
  return (
    <Chapter
      id="lexicon" label="Your lexicon" eyebrow="Your lexicon · every question" title="The five points, opened up"
      lede={adminOnly ? "Your answers for the Collective’s friendship book. This account has no page in it, so members don’t see them." : "Your page in the Collective’s friendship book. Only members see it, and only tabs you let them."}
    >
      <QueryGate query={state} what="your lexicon" problem={state.isError ? errorMessage(state.error) : undefined}>
        {(saved) => <LexiconForm {...rest} adminOnly={adminOnly} saved={saved}>{children}</LexiconForm>}
      </QueryGate>
      {/* This week's question is its own: it stands here until her answers are read, and if they can't be. */}
      {!state.data && children && <div className="me-extras">{children}</div>}
    </Chapter>
  );
}

function LexiconForm({ userId, saved, profile, avatar, adminOnly, point, given, onCover, children }: Shared & { saved: OwnLexicon }) {
  const [draft, setDraft] = React.useState<Draft>(saved);
  // The saved answers can change under the draft (the panel beside her star, her Looking to meet saved from the profile):
  // what she hasn't touched follows the new value, so Save never sends the old one back.
  const [base, setBase] = React.useState(saved);
  if (base !== saved) {
    setBase(saved);
    setDraft((d) => rebaseDraft(base, saved, d, given));
  }
  // "Saved." stays up for a moment after a save, then the bar leaves.
  const [done, setDoneState] = React.useState(false);
  const doneFlash = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (doneFlash.current) clearTimeout(doneFlash.current); }, []);
  const setDone = (on: boolean) => {
    if (doneFlash.current) clearTimeout(doneFlash.current);
    setDoneState(on);
    if (on) doneFlash.current = setTimeout(() => setDoneState(false), 2500);
  };
  const qc = useQueryClient();
  const save = useSaveLexicon(userId);
  // Only the bar's Save holds the fields still; a row saving itself as she leaves it never takes her next field from her.
  const [sending, setSending] = React.useState(false);
  const changes = lexiconChanges(saved, draft);
  const dirty = Object.keys(changes).length > 0;
  // The row she is leaving saves itself, so a link clicked straight from it waits for that save instead of warning her.
  const rowSave = React.useRef<Promise<unknown> | undefined>(undefined);
  useUnsavedGuard(dirty, "your lexicon", undefined, () => rowSave.current);
  const land = useFocusLanding();
  // Like the profile's save bar, this one floats at the window's foot only while there is something to say (ACC-06).
  const open = dirty || save.isPending || save.isError;
  const landing = () => changedFieldLanding(changes, [
    ...draft.cardPrompts.filter((p) => !saved.cardPrompts.includes(p)), ...saved.cardPrompts.filter((p) => !draft.cardPrompts.includes(p)),
  ]);

  const setAnswer = (id: PromptId, v: AnswerValue | undefined) => {
    setDone(false);
    setDraft((d) => ({ ...d, answers: { ...d.answers, [id]: v }, cardPrompts: v && filled(v) ? d.cardPrompts : d.cardPrompts.filter((p) => p !== id) }));
  };
  const togglePick = (id: PromptId) => {
    setDone(false);
    setDraft((d) => ({ ...d, cardPrompts: d.cardPrompts.includes(id) ? d.cardPrompts.filter((p) => p !== id) : [...d.cardPrompts, id] }));
  };
  // The saved answers are drawn back first, so where focus lands is picked from the page as it will be.
  function discard() {
    const after = landing();
    flushSync(() => { save.reset(); setDraft(saved); });
    land(after);
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!dirty) return;
    const after = landing();
    // What is saved by now, not only what this save answered: the panel beside her star may have saved since it went out.
    setSending(true);
    save.mutate(changes, { onSettled: () => setSending(false), onSuccess: (next) => { land(after); setDraft(qc.getQueryData(ownLexiconQuery(userId).queryKey) ?? next); setDone(true); } });
  }

  // Leaving a row saves it alone (what else is waiting stays in the bar). Nothing is typed away: what she has begun in the next
  // row is hers still, since the answer that comes back is laid under the draft (`rebaseDraft`).
  const leaveRow = (key: RowKey) => {
    const patch: LexiconPatch = {};
    if (key === "currently") {
      if (draft.currently.trim() !== saved.currently) patch.currently = draft.currently.trim();
    } else {
      const one = lexiconChanges(saved, draft).answers?.[key];
      if (one !== undefined) patch.answers = { [key]: one };
      if (draft.cardPrompts.includes(key) !== saved.cardPrompts.includes(key)) patch.cardPrompts = draft.cardPrompts;
    }
    if (!Object.keys(patch).length) return;
    const out: Promise<unknown> = save.mutateAsync(patch).then(() => setDone(true), () => { /* the bar says so */ })
      .finally(() => { if (rowSave.current === out) rowSave.current = undefined; });
    rowSave.current = out;
  };

  const helper = useQuery({ ...helperStateQuery(userId), retry: false }).data;
  const cover = coverOf(profile, avatar);
  const pickable = (id: PromptId) => ({
    picked: draft.cardPrompts.includes(id), canPick: draft.cardPrompts.length < LIMITS.cardAnswers, onPick: adminOnly ? undefined : () => togglePick(id),
  });

  const row = (id: PromptId) => {
    const value = draft.answers[id];
    const unsaved = JSON.stringify(filled(value) ? value : undefined) !== JSON.stringify(saved.answers[id]);
    return (
      <Row key={id} done={filled(saved.answers[id])} unsaved={unsaved} onCard={!adminOnly && draft.cardPrompts.includes(id)} onLeave={() => leaveRow(id)}>
        <PromptField soft form={FORM} id={id} value={value} onChange={(v) => setAnswer(id, v)} {...pickable(id)} />
        {helper && isHelpPrompt(id) && (
          <HelpMeWrite prompt={id} left={helper.left} current={value && "text" in value ? value.text : ""} onUse={(text) => setAnswer(id, { kind: PROMPTS[id].kind as "line" | "story", text })} />
        )}
      </Row>
    );
  };
  const seen = (tab: TabId) => !adminOnly && (
    <div className="me-foot">
      <label htmlFor={fid(`vis-${tab}`)} className="me-mono">Seen by<span className="sr-only">: who sees {tabLabel(tab)}</span></label>
      <Select
        id={fid(`vis-${tab}`)} className="me-seen" value={draft.visibility[tab]}
        onValueChange={(v) => { setDone(false); setDraft((d) => ({ ...d, visibility: { ...d.visibility, [tab]: v as Visibility } })); }}
      >
        {offered(saved.visibility[tab], draft.visibility[tab]).map((v) => <option key={v} value={v}>{seenBy(v)}</option>)}
      </Select>
    </div>
  );

  const coverValue: Record<CoverPart, string> = { headshot: "Added", name: profile.full_name, neighborhood: profile.neighborhood ?? "", profession: profile.role_title };
  return (
    <>
      {/* Nothing is typed while a save is out, so the answer it brings back never drops an edit. */}
      <fieldset disabled={sending} aria-label="The five points of your star" className="me-points" data-con={conOf(profile.neighborhood?.trim() ?? "")}>
        {POINT_ORDER.map((p) => {
          const at = progressOf(p, saved, cover);
          const ids = promptsOf(p);
          const now = p === point;
          return (
            <section key={p} aria-labelledby={fid(`point-${p}`)} className="me-point" data-current={now || undefined}>
              <p className="me-point__no">
                <MiniStar point={p} started={at.done > 0} lit={at.lit} current={now} /><span className="me-mono">{pointNumber(p)}</span>
                <b>{at.done} of {at.of}</b>
              </p>
              <h3 id={fid(`point-${p}`)}>{POINT_LABEL[p]}</h3>
              <Dots total={p === "cover" ? 4 : ids.length} needed={p === "cover" ? 4 : at.of} done={p === "cover" ? at.done : ids.length - at.open.length} />
              <p className="me-point__rule" data-close={(!at.lit && at.of - at.done === 1) || undefined}>
                {at.lit ? "Lit" : at.of - at.done === 1 && at.of > 1 ? "One answer to light" : RULE[p]}
              </p>
              <ul className="me-rows">
                {p === "cover" && at.needs.map((n) => (
                  <li key={n.key} className="me-row">
                    <div className="me-row__line" data-done={n.done || undefined}>
                      <Mark done={n.done} />
                      <span className="me-row__q">{n.label}</span>
                      {n.done ? <span className="me-row__val">{coverValue[n.part!]}</span>
                        : <TextButton look="tool" onClick={() => onCover(n.part!)}>Add<span className="sr-only"> your {n.label.toLowerCase()}</span></TextButton>}
                    </div>
                  </li>
                ))}
                {p === "cover" ? (
                  <Row done={!!saved.currently} unsaved={draft.currently.trim() !== saved.currently} onLeave={() => leaveRow("currently")}>
                    <div className="air-ask grid gap-1.5">
                      <label htmlFor={fid("currently")} className="air-lbl">Currently</label>
                      <LineField
                        soft id={fid("currently")} form={FORM} value={draft.currently} maxLength={LIMITS.currently} placeholder="e.g. launching my spring collection"
                        onValue={(currently) => { setDone(false); setDraft((d) => ({ ...d, currently })); }}
                      />
                      <p className="text-xs text-app-muted">{adminOnly ? "One line" : "One line on your card"}, in your own words. Change it whenever you like.</p>
                    </div>
                  </Row>
                ) : ids.map(row)}
              </ul>
              {p === "cover" ? !adminOnly && (
                <div className="me-foot">
                  <p className="me-mono">Seen by</p>
                  <span className="me-seen">{profile.status === "approved" && profile.directory_visible ? "All members" : "Only you, for now"}</span>
                </div>
              ) : seen(p)}
            </section>
          );
        })}
      </fieldset>

      <div className="me-extra">
        <RuledHeading>Extra pages · they don’t count toward your star</RuledHeading>
        <div className="me-extras">
          <fieldset disabled={sending} className="contents" aria-label="Extra pages">
            <Extra tab="fun" eyebrow="Whenever you like" line="Light questions, just for fun." foot={seen("fun")}>
              <ul className="me-rows">{FUN.map(row)}</ul>
              <CoffeeOrTea value={draft.answers.coffee_or_tea} onChange={(v) => setAnswer("coffee_or_tea", v)} {...pickable("coffee_or_tea")} />
            </Extra>
            {/* This month holds only who sees it and what she said yes to, so without a page there is nothing in it. */}
            {!adminOnly && (
              <Extra tab="month" eyebrow="From your RSVPs" line="The events you’re going to." foot={seen("month")}>
                <Going userId={userId} approved={profile.status === "approved"} />
              </Extra>
            )}
            <Extra tab="articles" eyebrow="Links" line={adminOnly ? "Your Instagram and LinkedIn." : "Your articles, Instagram and LinkedIn. A published article also gets its own link and goes to the feed."} foot={seen("articles")}>
              <ul className="me-rows">{SOCIALS.map(row)}</ul>
            </Extra>
          </fieldset>
          {children}
        </div>
      </div>

      {/* Its fields join by `form`: this week's question, among the cards, has a form of its own. The form draws no box
          (`contents`), so its bar floats at the window's foot all along the lexicon, not only under it. */}
      <form id={FORM} noValidate onSubmit={submit} className="contents">
        <SaveBar
          place="float" error={save.isError && errorMessage(save.error)}
          state={save.isPending ? "saving" : save.isError ? "failed" : dirty ? "dirty" : done ? "saved" : "rest"}
          status={save.isPending ? "Saving…" : dirty ? "Unsaved lexicon changes" : done ? "Saved." : ""}
        >
          {dirty && (
            // Pressed, it leaves the focus where it was, so the row she is in isn't left, and saved, on the way to throwing it away.
            <Button variant="outline" size="compact" disabled={save.isPending} data-discard onMouseDown={(e) => e.preventDefault()} onClick={discard}>
              Discard<span className="sr-only"> lexicon changes</span>
            </Button>
          )}
          {open && <Button type="submit" disabled={!dirty} busy={save.isPending} busyLabel="Saving…">Save lexicon</Button>}
        </SaveBar>
      </form>
    </>
  );
}

/** One question in its row: whether it is answered, and its field right there to type in; leaving the row saves it. */
function Row({ done, unsaved, onCard, onLeave, children }: {
  done: boolean; unsaved?: boolean; onCard?: boolean; onLeave: () => void; children: React.ReactNode;
}) {
  return (
    <li className="me-row" data-inline onBlur={(e) => {
      const to = e.relatedTarget as Element | null;
      if (!e.currentTarget.contains(to) && !to?.closest("[data-discard]")) onLeave();
    }}>
      <div className="me-row__line" data-done={done || undefined}>
        <Mark done={done} />
        <div className="me-row__field">
          {children}
          {(unsaved || onCard) && <small className="me-row__flag">{unsaved ? "Not saved yet" : "On your card"}</small>}
        </div>
      </div>
    </li>
  );
}

function Extra({ tab, eyebrow, line, foot, children }: { tab: TabId; eyebrow: string; line: string; foot: React.ReactNode; children: React.ReactNode }) {
  const headingId = fid(`extra-${tab}`);
  return (
    <section aria-labelledby={headingId} className="air-card air-card--stone">
      <p className="air-card__eye">{eyebrow}</p>
      <header className="air-ch"><div><h3 id={headingId}>{tabLabel(tab)}</h3><p className="air-sub">{line}</p></div></header>
      {children}
      {foot}
    </section>
  );
}

/** One tap answers it; tapping the same again takes it back. */
function CoffeeOrTea({ value, onChange, picked, canPick, onPick }: {
  value: AnswerValue | undefined; onChange: (v: AnswerValue | undefined) => void; picked: boolean; canPick: boolean; onPick?: () => void;
}) {
  const id = "coffee_or_tea";
  const now = value?.kind === "choice" ? value.choice : undefined;
  return (
    <div id={fid(id)} className="me-tea">
      <p id={fid(`${id}-label`)}>{PROMPTS[id].label}</p>
      <FilterPills
        labelledBy={fid(`${id}-label`)} size="xs" value={now} options={(Object.keys(CHOICES) as Choice[]).map((c) => ({ value: c, label: CHOICES[c] }))}
        onChange={(c) => onChange(c === now ? undefined : { kind: "choice", choice: c! })}
      />
      {onPick && (now || picked) && (
        <Checkbox compact checked={picked} disabled={!picked && !canPick} onChange={onPick} label={`Show on my card${!picked && !canPick ? ` (up to ${LIMITS.cardAnswers})` : ""}`} />
      )}
    </div>
  );
}

/** What she has said yes to and is still ahead, soonest first; her RSVPs under Events are where it changes. */
function Going({ userId, approved }: { userId: string; approved: boolean }) {
  const off = approved ? {} : { enabled: false };
  const events = useQuery({ ...eventsQuery, ...off }).data;
  const plans = useQuery({ ...plansQuery(userId), ...off }).data;
  const going = events && plans ? events.filter((e) => plans.some((p) => p.eventId === e.id && p.status === "GOING")).slice(0, 4) : [];
  if (!going.length) return <p className="me-quiet">{approved ? "Nothing yet. Say you’re going to an event and it shows here." : "Your events show here once you’re welcomed in."}</p>;
  return (
    <ul className="me-rows">
      {going.map((e) => {
        const when = eventWhen(e.starts_at);
        return (
          <li key={e.id} className="me-row">
            <div className="me-row__line" data-done>
              <Mark done />
              <span className="me-row__q">{e.title}<small>{[placeName(e), when.time].filter(Boolean).join(" · ")}</small></span>
              <span className="me-row__val">{when.month} {when.day}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
