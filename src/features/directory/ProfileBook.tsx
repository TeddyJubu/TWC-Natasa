// Her book (owner's design, 2026-12-19; DESIGN.md "Profile"): the pages with something on them, two to a spread on a
// wide screen and one under another on a tablet or a phone, with the index that runs down its edge there and across its
// top here. What is on each page is profile-pages.ts's; only what the payload carries is drawn.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ButtonAnchor, Icon, Img, LoadError, Loading, Popover, PopoverPanel, PopoverTrigger, TextLink, type IconName } from "@/ui";
import { conName } from "./constellations";
import { meTooLine } from "./lexicon-text";
import { offerSize, PAGE_LABELS, spreadsOf, type BookLink, type BookPage } from "./profile-pages";
import type { AnswerView, LexiconCard, MonthEvent, PromptId } from "./lexicon-shape";
import type { PortfolioPhoto } from "@/features/portfolio/portfolio";

export type LoadMeToo = (prompt: PromptId) => Promise<LexiconCard[]>;

const zone = "America/New_York";
const monthFmt = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: zone });
const dayFmt = new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone: zone });
const whenFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: zone });
const untilFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const FAVORITE_ICON: Partial<Record<PromptId, IconName>> = { book: "book-open", screen: "tv", podcast: "mic", song: "music", dream_trip: "map", spot: "map-pin" };
const label = (a: AnswerView) => PAGE_LABELS[a.prompt] ?? a.label;
const two = (n: number) => String(n).padStart(2, "0");

/** Who else has this favorite: a count that opens their names. Nobody yet, nothing drawn. */
function MeToo({ a, slug, loadMeToo }: { a: AnswerView; slug: string; loadMeToo: LoadMeToo }) {
  const [open, setOpen] = React.useState(false);
  const { count, you } = a.meToo!;
  const list = useQuery({ queryKey: ["lexicon", "me-too", slug, a.prompt], queryFn: () => loadMeToo(a.prompt), ...(open && count > 0 ? {} : { enabled: false }) }); // only ever off, so the workbench never reads
  if (count === 0) return you ? <p className="lex-metoo" data-you>You too</p> : null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="lex-metoo" data-you={you || undefined}>
        <span aria-hidden>✦</span> Me too · {you ? `You too, and ${count} more` : meTooLine(a.prompt, count)}
      </PopoverTrigger>
      <PopoverPanel look="soft" align="start" className="lex-metoo-pop" aria-label={`Members who share “${a.text}”`}>
        <h3>{a.text}</h3>
        {list.isError ? <LoadError message="We couldn’t load them right now." error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <Loading /> : (
          <ul>
            {list.data.map((m) => (
              <li key={m.key}><TextLink look="quiet" to="/members/$slug" params={{ slug: m.slug }}>{m.name}</TextLink>{m.constellation && <span className="text-sb-muted"> · {conName(m.constellation)}</span>}</li>
            ))}
          </ul>
        )}
      </PopoverPanel>
    </Popover>
  );
}

/** One answer under its label: a line, her list as chips, or the word her friends use in their hand. */
function Entry({ a }: { a: AnswerView }) {
  const v = a.value;
  if (a.prompt === "friends_word") return <div className="book-word"><dt>{label(a)}</dt><dd>{a.text}</dd></div>;
  return (
    <div data-long={v.kind === "story" || v.kind === "list" || undefined}>
      <dt>{label(a)}</dt>
      {v.kind === "list" ? <dd><ul className="book-chips">{v.items.map((item, i) => <li key={`${i}-${item}`}>{item}</li>)}</ul></dd> : <dd>{a.text}</dd>}
    </div>
  );
}

/** What she is offering, as a coupon to tear out; the size of it set large when her words name one. */
function Offer({ a, website }: { a: AnswerView; website?: string }) {
  const ends = a.value.kind === "promotion" ? a.value.ends : undefined;
  const size = offerSize(a.text);
  return (
    <div className="book-offer" data-long>
      <dt>On offer now{ends && ` · through ${untilFmt.format(new Date(`${ends}T12:00:00Z`))}`}</dt>
      <dd>{a.text}</dd>
      {size && <dd aria-hidden className="book-offer__size">{size}</dd>}
      {website && <dd className="book-offer__go"><ButtonAnchor href={website} newTab>Her website</ButtonAnchor></dd>}
    </div>
  );
}

/** A photo of hers, mounted and taped into the page, with her own words for it. */
function Taped({ photo, lean }: { photo: PortfolioPhoto; lean: "left" | "right" }) {
  return (
    <figure className="book-photo" data-lean={lean}>
      <Img src={photo.url} alt="" loading="lazy" decoding="async" />
      <figcaption>{photo.alt}</figcaption>
    </figure>
  );
}

function Favorites({ answers, slug, loadMeToo, photo }: { answers: AnswerView[]; slug: string; loadMeToo: LoadMeToo; photo?: PortfolioPhoto }) {
  const motto = answers.find((a) => a.prompt === "motto");
  const cards = answers.filter((a) => a !== motto);
  return (
    <>
      {cards.length > 0 && (
        <dl className="book-favs">
          {cards.map((a) => (
            <div key={a.prompt}>
              <dt><span aria-hidden><Icon name={FAVORITE_ICON[a.prompt] ?? "heart"} /></span>{label(a)}</dt>
              <dd>{a.value.kind === "title" ? <><b>{a.value.title}</b>{a.value.by && <> <span>{a.value.by}</span></>}</> : a.value.kind === "place" ? <><b>{a.value.place}</b>{a.value.country && <> <span>{a.value.country}</span></>}</> : <b>{a.text}</b>}</dd>
              {a.meToo && <dd><MeToo a={a} slug={slug} loadMeToo={loadMeToo} /></dd>}
            </div>
          ))}
        </dl>
      )}
      {(motto || photo) && (
        <div className="book-line">
          {motto && <dl><div className="book-motto"><dt>{label(motto)}</dt><dd>{motto.text}</dd>{motto.meToo && <dd><MeToo a={motto} slug={slug} loadMeToo={loadMeToo} /></dd>}</div></dl>}
          {photo && <Taped photo={photo} lean="right" />}
        </div>
      )}
    </>
  );
}

function Month({ events }: { events: readonly MonthEvent[] }) {
  return (
    <div className="book-sub">
      <h3>This month, you’ll find me at</h3>
      <ul className="book-events">
        {events.map((e) => {
          const d = new Date(e.starts_at);
          return (
            <li key={e.id}>
              <Link to="/events/$slug" params={{ slug: e.slug }}>
                <time dateTime={e.starts_at}>{monthFmt.format(d)}<b>{dayFmt.format(d)}</b></time>
                <span><strong>{e.title}</strong><span>{[whenFmt.format(d), e.location || e.neighborhood].filter(Boolean).join(" · ")}</span></span>
                <span aria-hidden className="book-events__go">See it <Icon name="arrow-right" /></span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Links({ links, name }: { links: readonly BookLink[]; name: string }) {
  return (
    <div className="book-sub">
      <h3>Find me</h3>
      <ul aria-label={`${name}’s links`} className="book-links">
        {links.map((l) => <li key={l.href}><ButtonAnchor href={l.href} newTab variant="outline"><Icon name={l.icon} />{l.label}</ButtonAnchor></li>)}
      </ul>
    </div>
  );
}

export interface ProfileBookProps {
  card: LexiconCard; name: string; pages: BookPage[];
  links: readonly BookLink[]; events: readonly MonthEvent[]; monthFailed: boolean; website?: string;
  /** The photos taped in: one beside her story, one beside the line she lives by. */
  storyPhoto?: PortfolioPhoto; linePhoto?: PortfolioPhoto;
  loadMeToo: LoadMeToo;
  /** On what she is looking for: the reader who knows someone (IntroduceButton), on another member's page. */
  knowSomeone?: React.ReactNode;
}

function PageBody({ page, ...p }: { page: BookPage } & ProfileBookProps) {
  const { answers } = page;
  if (page.id === "favorites") return <Favorites answers={answers} slug={p.card.slug} loadMeToo={p.loadMeToo} photo={p.linePhoto} />;
  if (page.id === "looking") {
    return (
      <dl className="book-asks">
        {answers.map((a) => <div key={a.prompt}><dt>{label(a)}</dt><dd>{a.text}</dd>{a.prompt === "looking_for" && p.knowSomeone && <dd className="book-asks__act">{p.knowSomeone}</dd>}</div>)}
      </dl>
    );
  }
  return (
    <>
      {page.id === "story" && p.storyPhoto && <Taped photo={p.storyPhoto} lean="left" />}
      {answers.length > 0 && <dl className="book-qa">{answers.map((a) => a.prompt === "promotion" ? <Offer key={a.prompt} a={a} website={p.website} /> : <Entry key={a.prompt} a={a} />)}</dl>}
      {page.id === "fun" && p.events.length > 0 && <Month events={p.events} />}
      {page.id === "fun" && p.monthFailed && <LoadError message="We couldn’t load the calendar right now." />}
      {page.id === "fun" && p.links.length > 0 && <Links links={p.links} name={p.name} />}
    </>
  );
}

export function ProfileBook(props: ProfileBookProps) {
  const { pages, card, name } = props;
  const number = new Map(pages.map((p, i) => [p.id, two(i + 2)])); // 01 is the cover
  const place = card.constellation ? conName(card.constellation) : "The Women’s Collective";
  let side = 0;
  return spreadsOf(pages).map((spread) => (
    <div key={spread[0]![0]!.id} className="book-spread" data-solo={spread.length === 1 || undefined}>
      {spread.map((sections, i) => {
        side += 1;
        return (
          <div key={sections[0]!.id} className="book-page">
            {sections.map((page) => (
              <section key={page.id} id={page.anchor} data-page={page.id} className="book-sec" aria-labelledby={`${page.anchor}-h`}>
                <header><span aria-hidden>{number.get(page.id)}</span><h2 id={`${page.anchor}-h`}>{page.title}</h2></header>
                <PageBody page={page} {...props} />
              </section>
            ))}
            <p aria-hidden className="book-folio">{i ? <><span>{place}</span><span>Page {side}</span></> : <><span>Page {side} · {name}</span><span>{place}</span></>}</p>
          </div>
        );
      })}
    </div>
  ));
}

export type IndexEntry = { id: string; anchor: string; label: string };

/** The index: a link to each page, the ones on screen in their own colour. */
export function BookIndex({ label: name, entries }: { label: string; entries: IndexEntry[] }) {
  const row = React.useRef<HTMLUListElement>(null);
  const [on, setOn] = React.useState<ReadonlySet<string>>(new Set());
  const anchors = entries.map((e) => e.anchor).join(" ");
  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const seen = new Set<string>();
    const watch = new IntersectionObserver((changes) => {
      for (const c of changes) if (c.isIntersecting) seen.add(c.target.id); else seen.delete(c.target.id);
      setOn(new Set(seen));
    }, { rootMargin: "-40% 0px -50% 0px" });
    for (const id of anchors.split(" ")) { const el = document.getElementById(id); if (el) watch.observe(el); }
    return () => watch.disconnect();
  }, [anchors]);
  // Across the top it slides: the page being read keeps its tab in sight.
  React.useEffect(() => {
    const ul = row.current, at = ul?.querySelector<HTMLElement>("[data-on]");
    if (ul && at && ul.scrollWidth > ul.clientWidth) ul.scrollLeft = at.offsetLeft - (ul.clientWidth - at.offsetWidth) / 2;
  }, [on]);
  return (
    <nav aria-label={name} className="book-index">
      <ul ref={row}>
        {entries.map((e, i) => (
          <li key={e.id} data-page={e.id} data-on={on.has(e.anchor) || undefined}><a href={`#${e.anchor}`}><span aria-hidden>{two(i + 1)}</span> {e.label}</a></li>
        ))}
      </ul>
    </nav>
  );
}
