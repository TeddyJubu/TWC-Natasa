// Her profile page (spec §3): the cover (the large polaroid, her name, work, pill, star number, constellation, member
// since, stickers and the profile star, Say hi), the "You both" strip for another member, and the notebook tabs with
// their answers, Me too on favorites and This month from her RSVPs. Only tabs in the payload are drawn (the server
// leaves out what the reader may not see); a tab with nothing in it gets §9's empty state, worded for her or for a reader.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { safeHref } from "@/index";
import { ButtonAnchor, ButtonLink, Img, Loading, LoadError, Popover, PopoverPanel, PopoverTrigger, TextLink } from "@/ui";
import { conName } from "./constellations";
import { BusinessLogo, CornerStickers, FullStar, Polaroid } from "./LexiconCard";
import type { BadgeId } from "@/features/badges/rules";
import { meTooLine, SAY_HI_HREF, youBothLine } from "./lexicon-text";
import { ProfileStar } from "./ProfileStar";
import type { AnswerView, LexiconCard, LexiconProfile as Profile, MonthEvent, ProfileTab, PromptId, TabId } from "./lexicon-shape";
import { Tab, TabList, TabPanel, TabPanels, Tabs } from "@/ui";

export type { MonthEvent };

export type MonthState = { status: "pending" } | { status: "error" } | { status: "ok"; events: MonthEvent[] };

export interface LexiconProfileProps {
  profile: Profile;
  /** "This month", read only when her profile carries that tab. */
  month?: MonthState;
  /** The members who share one of her favorites (Me too), loaded when the list opens. */
  loadMeToo: (prompt: PromptId) => Promise<LexiconCard[]>;
  /** More buttons beside Say hi or Edit your lexicon (Share, Introduce me), mounted by the page. */
  actions?: React.ReactNode;
  /** The empty "You both" strip's button (§9 "Find out what you share. Book a coffee."), mounted by the page; Say hi when none. */
  bothAction?: React.ReactNode;
  /** Her answer to this week's question, when she gave one this reader may see. */
  thisWeek?: { question: string; answer: string };
  /** Other features' tabs (Portfolio, Articles, My market, Guestbook), in the spec's order after her own pages; the page passes only the ones
   *  this reader may see. Each stays mounted while hidden, so a half-written note survives a tab switch. */
  extraTabs?: { id: string; label: string; body: React.ReactNode }[];
  /** Her badges from `memberBadgesQuery`, for the cover's stickers (the card's own Founding and Ambassador until read). */
  badges?: readonly BadgeId[];
  /** "You both" as one sentence (the AI parts, SYE-94), when the page has one; the facts' own line otherwise. */
  bothSummary?: string;
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name;

const EMPTY_OWN: Record<TabId, string> = {
  story: "Your My story page is empty. Add 3 and light up a point of your star.",
  business: "Your My business page is empty. Add what you do and a project or promotion, and light up a point of your star.",
  looking: "Your Looking for page is empty. Say what you’re looking for and light up a point of your star.",
  favorites: "Your Favorites page is empty. Add 3 and light up a point of your star.",
  fun: "Your Just for fun page is empty. Add an answer or two.",
  month: "Nothing on your calendar this month. The events you RSVP to show here.",
  articles: "Your Articles and socials page is empty. Add your Instagram or LinkedIn, or publish an article.",
};

const monthFmt = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "America/New_York" });
const dayFmt = new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone: "America/New_York" });
const whenFmt = new Intl.DateTimeFormat("en-US", { weekday: "long", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

function Answer({ a, slug, loadMeToo }: { a: AnswerView; slug: string; loadMeToo: LexiconProfileProps["loadMeToo"] }) {
  const v = a.value;
  const long = v.kind === "story";
  return (
    <div className={long || v.kind === "list" ? "lex-wide" : undefined}>
      <dt>{a.label}</dt>
      {v.kind === "list" ? (
        <dd><ul>{v.items.map((item, i) => <li key={`${i}-${item}`}>{item}</li>)}</ul></dd>
      ) : (
        <dd className={long ? "lex-long" : undefined}>{a.text}</dd>
      )}
      {a.meToo && <MeToo a={a} slug={slug} loadMeToo={loadMeToo} />}
    </div>
  );
}

function MeToo({ a, slug, loadMeToo }: { a: AnswerView; slug: string; loadMeToo: LexiconProfileProps["loadMeToo"] }) {
  const [open, setOpen] = React.useState(false);
  const { count, you } = a.meToo!;
  const list = useQuery({ queryKey: ["lexicon", "me-too", slug, a.prompt], queryFn: () => loadMeToo(a.prompt), ...(open && count > 0 ? {} : { enabled: false }) }); // only ever off, so the workbench never reads
  const words = you ? (count > 0 ? `You too, and ${count} more` : "You too") : meTooLine(a.prompt, count);
  // Every favorite carries Me too (§5.2); with nobody yet it is a quiet line, not a button with nothing behind it.
  if (count === 0 && !you) return <p className="lex-metoo" data-none><span aria-hidden>✦</span> Me too · No one else yet</p>;
  if (count === 0) return <p className="lex-metoo" data-you>{words}</p>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="lex-metoo" data-you={you || undefined}>
        <span aria-hidden>✦</span> Me too · {words}
      </PopoverTrigger>
      <PopoverPanel look="soft" align="start" className="lex-metoo-pop" aria-label={`Members who share “${a.text}”`}>
        <h3>{a.text}</h3>
        {list.isError ? <LoadError message="We couldn’t load them right now." onRetry={() => list.refetch()} /> : list.isPending ? <Loading /> : (
          <ul>
            {list.data.map((m) => (
              <li key={m.key}><TextLink look="quiet" to="/members/$slug" params={{ slug: m.slug }}>{m.name}</TextLink>{m.neighborhood && <span className="text-sb-muted"> · {m.neighborhood}</span>}</li>
            ))}
          </ul>
        )}
      </PopoverPanel>
    </Popover>
  );
}

function Empty({ tab, own, name }: { tab: ProfileTab; own: boolean; name: string }) {
  if (own) {
    return (
      <div className="lex-empty">
        <p>{EMPTY_OWN[tab.id]}</p>
        {tab.id !== "month" ? <ButtonLink to="/account" size="caps">Fill it in</ButtonLink> : <ButtonLink to="/events" variant="outline" size="caps">See events</ButtonLink>}
      </div>
    );
  }
  if (tab.id === "month") return <div className="lex-empty"><p>Nothing on {name}’s calendar this month yet.</p></div>;
  return (
    <div className="lex-empty">
      <p>{name} hasn’t filled this page yet. Ask her a question?</p>
      <ButtonLink to={SAY_HI_HREF} size="caps">Say hi<span className="sr-only"> to {name}</span></ButtonLink>
    </div>
  );
}

function Month({ state, tab, own, name }: { state?: MonthState; tab: ProfileTab; own: boolean; name: string }) {
  if (state?.status === "error") return <LoadError message="We couldn’t load the calendar right now." />;
  if (state?.status !== "ok") return <Loading>Loading the calendar…</Loading>;
  if (state.events.length === 0) return <Empty tab={tab} own={own} name={name} />;
  return (
    <ul className="lex-month">
      {state.events.map((e) => {
        const d = new Date(e.starts_at);
        return (
          <li key={e.id}>
            <Link to="/events/$slug" params={{ slug: e.slug }}>
              <time dateTime={e.starts_at}>{monthFmt.format(d)}<b>{dayFmt.format(d)}</b></time>
              <span><strong>{e.title}</strong><span>{[whenFmt.format(d), e.location || e.neighborhood].filter(Boolean).join(" · ")}</span></span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function LexiconProfile({ profile, month, loadMeToo, actions, bothAction, thisWeek, extraTabs = [], badges, bothSummary }: LexiconProfileProps) {
  const { card, own, star, tabs, youBoth } = profile;
  const name = first(card.name);
  const work = [card.role, card.business].filter(Boolean).join(" · ");
  const since = profile.memberSince ? new Date(profile.memberSince).getUTCFullYear() : undefined;
  const website = profile.website ? safeHref(profile.website) : undefined;
  const both = youBoth ? youBothLine(youBoth) : "";
  const promotion = card.tier === "business" ? card.back.promotion : undefined;
  const nameId = React.useId();
  const [tab, setTab] = React.useState<string>();
  const pages = [...tabs, ...extraTabs].map((t) => t.id as string);
  const open = tab && pages.includes(tab) ? tab : pages[0] ?? "";
  const eyebrow = [card.constellation && conName(card.constellation), since && `Member since ${since}`].filter(Boolean).join(" · ");

  return (
    <div data-con={card.constellation}>
      {profile.cover && <div className="lex-banner"><Img src={profile.cover} alt="" fetchPriority="high" /></div>}
      <section className="lex-sheet lex-cover" aria-labelledby={nameId}>
        <p className="lex-tab">{card.constellation && <span>{conName(card.constellation)}</span>}{card.ambassador && <b>Ambassador</b>}<span className="lex-tab-no">Star #{card.catalogueNumber}</span></p>
        <div className="relative">
          <Polaroid card={card} sizes="(min-width: 820px) 340px, 90vw" eager />
          <CornerStickers card={card} badges={badges} />
          {card.tier === "business" && <span className="lex-ribbon" role="img" aria-label="Business member"><span aria-hidden>★</span></span>}
        </div>
        <div className="lex-cover-txt">
          {eyebrow && <p className="lex-eyebrow">{eyebrow}</p>}
          <h1 id={nameId} className="lex-title">{card.name}</h1>
          {(work || card.logo) && <p className="lex-work"><BusinessLogo card={card} />{work}</p>}
          {(card.neighborhood || card.starFull) && (
            <p className="lex-meta">{card.neighborhood && <span className="lex-pill">{card.neighborhood}</span>}{card.starFull && <FullStar />}</p>
          )}
          {card.currently && <p className="lex-currently"><span>Currently:</span> {card.currently}</p>}
          {promotion && <p className="lex-promo"><span>Now</span> {promotion}</p>}
          {thisWeek && (
            <figure className="lex-week">
              <figcaption><span>This week</span> {thisWeek.question}</figcaption>
              <blockquote>{thisWeek.answer}</blockquote>
            </figure>
          )}
          <ProfileStar star={star} own={own} />
          {profile.bio?.trim() && <p className="lex-bio">{profile.bio}</p>}
          <div className="lex-cover-acts">
            {own ? (
              <ButtonLink to="/account" size="caps">Edit your lexicon</ButtonLink>
            ) : (
              <ButtonLink to={SAY_HI_HREF} size="caps">Say hi<span className="sr-only"> to {card.name}</span></ButtonLink>
            )}
            {website && (
              <ButtonAnchor href={website} newTab variant="outline" size="caps">
                Website <span aria-hidden>↗</span>
              </ButtonAnchor>
            )}
            {actions}
          </div>
        </div>
      </section>

      {youBoth && (
        <section className="lex-both" aria-label="What you share">
          <span className="lex-both-k" aria-hidden>✦ In common</span>
          {both ? <p>{bothSummary ?? `${both}.`}</p> : (
            <>
              <p>Find out what you share. Book a coffee.</p>
              {bothAction ?? <ButtonLink to={SAY_HI_HREF} variant="outline" size="caps">Say hi<span className="sr-only"> to {card.name}</span></ButtonLink>}
            </>
          )}
        </section>
      )}

      {(tabs.length > 0 || extraTabs.length > 0) && (
        <Tabs value={open} onChange={setTab} className="lex-book">
          <TabList label={own ? "Your pages" : `${name}’s pages`} look="book">
            {[...tabs, ...extraTabs].map((t) => <Tab key={t.id} value={t.id}>{t.label}</Tab>)}
          </TabList>
          <TabPanels on={open}>
          {tabs.map((t) => (
            <TabPanel key={t.id} value={t.id} className="lex-sheet lex-page">
              {t.id === "month" ? <Month state={month} tab={t} own={own} name={name} /> : t.answers.length === 0 ? <Empty tab={t} own={own} name={name} /> : (
                <dl className="lex-qa">{t.answers.map((a) => <Answer key={a.prompt} a={a} slug={card.slug} loadMeToo={loadMeToo} />)}</dl>
              )}
            </TabPanel>
          ))}
          {extraTabs.map((t) => <TabPanel key={t.id} value={t.id} keepMounted className="lex-sheet lex-page">{t.body}</TabPanel>)}
          </TabPanels>
        </Tabs>
      )}
    </div>
  );
}
