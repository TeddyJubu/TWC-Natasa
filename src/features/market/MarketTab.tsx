// A profile's My market tab (Nataša's Lexicon spec §3, §8; task SYE-65), self-contained for the profile page to mount
// with the member's slug: it asks the server, which answers null whenever this reader may not see the tab (signed out,
// not a member, a hidden or constellation-only tab, a Guest's tier, nothing to show), and then renders nothing. Her own
// empty tab points her at /account; an admin may take a listing down here, with a confirm step of its own.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { KIND_LABELS, type MarketItemView } from "./market";
import { marketTabQuery, useRemoveMarketItem } from "./queries";
import { Button, Flag, FormAlert, LoadError, TextLink } from "@/ui";

const endLabel = (d: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

export function MarketTab({ slug, className, heading: H = "h2" }: { slug: string; className?: string; heading?: "h2" | "h3" }) {
  const query = useQuery(marketTabQuery(slug));
  const headingId = React.useId();
  const section = React.useRef<HTMLElement>(null);
  // A listing taken down takes its button with it: focus goes to the market's heading. The last one takes the whole
  // market, this component included (the profile page stops drawing it), so then it goes to the page at once.
  const land = useFocusLanding();
  const last = query.data?.items.length === 1;
  const landed = () => {
    if (!last) return land(() => document.getElementById(headingId));
    const at = document.activeElement;
    if (!at || at === document.body || section.current?.contains(at)) document.getElementById("main")?.focus();
  };
  const tab = query.data;
  if (query.isError && tab === undefined) {
    return (
      <LoadError className={className} message="We couldn’t load this market." error={query.error} onRetry={() => query.refetch()} />
    );
  }
  if (!tab) return null;
  return (
    <section ref={section} aria-labelledby={headingId} className={cn("flex flex-col gap-4", className)}>
      <H id={headingId} tabIndex={-1} className="twc-eyebrow text-sb-ink outline-none">{tab.own ? "My market" : `${tab.name}’s market`}</H>
      {tab.items.length === 0 ? (
        <p className="text-[17px] leading-[1.6]">
          Your market is empty. <TextLink to="/account" hash="market">Add something to sell, swap or give away</TextLink>.
        </p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(260px,100%),1fr))] gap-4">
          {tab.items.map((item) => <Item key={item.id} item={item} admin={tab.admin} onTaken={landed} />)}
        </ul>
      )}
    </section>
  );
}

function Item({ item, admin, onTaken }: { item: MarketItemView; admin: boolean; onTaken: () => void }) {
  return (
    <li className="flex flex-col gap-2 border border-sb-ink bg-sb-paper p-5">
      <p className="flex flex-wrap items-center gap-2">
        <Flag>{KIND_LABELS[item.kind]}</Flag>
        {item.price && <span className="font-plex text-xs uppercase tracking-[0.08em]">{item.price}</span>}
      </p>
      <p className="twc-words text-[20px] font-semibold leading-[1.3] break-words">{item.title}</p>
      {item.details && <p className="whitespace-pre-line break-words text-[15px] leading-[1.55]">{item.details}</p>}
      {item.endsOn && <p className="font-plex text-xs uppercase tracking-[0.08em] text-sb-muted">{item.expired ? "Ended" : "Until"} {endLabel(item.endsOn)}</p>}
      {admin && <TakeDown item={item} onTaken={onTaken} />}
    </li>
  );
}

/** Admins: takes a listing down after one confirm step, inline (the profile page has no confirm dialog of its own). */
function TakeDown({ item, onTaken }: { item: MarketItemView; onTaken: () => void }) {
  const remove = useRemoveMarketItem();
  const [asking, setAsking] = React.useState(false);
  // Each step replaces the button that opened it, so focus moves with it: to Keep it on asking, back to Take down after.
  const moved = React.useRef(false);
  const keep = React.useRef<HTMLButtonElement>(null);
  const open = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (!moved.current) return;
    (asking ? keep : open).current?.focus();
  }, [asking]);
  const step = (next: boolean) => { moved.current = true; setAsking(next); };
  if (!asking) return <div><Button ref={open} variant="outline" size="caps" onClick={() => step(true)}>Take down</Button></div>;
  return (
    <div role="group" aria-label={`Take down “${item.title}”`} className="flex flex-col gap-2 border-t border-sb-ink pt-3">
      <p className="text-sm">Take this listing down for good? The admins’ log records that you did.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="caps" busy={remove.isPending} busyLabel="Taking it down…" onClick={() => void remove.mutateAsync(item.id).then(onTaken, () => undefined)}>Take it down</Button>
        <Button ref={keep} variant="outline" size="caps" disabled={remove.isPending} onClick={() => { remove.reset(); step(false); }}>Keep it</Button>
      </div>
      {remove.isError && <FormAlert>We couldn’t take it down. Try again.</FormAlert>}
    </div>
  );
}
