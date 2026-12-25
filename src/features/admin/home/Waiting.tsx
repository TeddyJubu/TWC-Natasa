// "Waiting on you": everything that needs an admin's decision, in one list beside the item that is open. From lg the two
// are panes of one worktable; below it the list stands alone and an item opens over the page. Look: waiting.css.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useBelowLg } from "@/app/layout/narrow";
import { DialogPresence, DialogShell, FilterPills, QueryGate, Skeleton, Tick } from "@/ui";
import { NamesError, OutcomeLine } from "../kit";
import { KeptState } from "../kit-shared";
import { adminMembersQuery } from "../queries";
import { useWaiting } from "../waiting";
import { Block } from "./block";
import { useWaitingDecisions } from "./waiting-decide";
import { OpenItem } from "./waiting-item";
import { KIND_LIST, KINDS, listOf, nextOpen, waitingItems, waitingSentence, type WaitingItem, type WaitingKind } from "./waiting-items";
import { KindMark, WaitingList } from "./waiting-list";

type Filter = WaitingKind | "all";

export function Waiting() {
  const lists = useWaiting();
  const { applications, inbox, reviews, bookings, zoom, counts } = lists;
  const members = useQuery(adminMembersQuery);
  const items = React.useMemo(
    () => waitingItems({ applications: applications.data, inbox: inbox.data, reviews: reviews.data, bookings: bookings.data, zoom: zoom.data }, { list: members.data, failed: members.isError }),
    [applications.data, inbox.data, reviews.data, bookings.data, zoom.data, members.data, members.isError],
  );
  // The table shows once every list has answered, and stays while one that failed is asked again.
  const [ready, setReady] = React.useState(false);
  if (!ready && KIND_LIST.every((kind) => !lists[kind].isPending)) setReady(true);
  const missing = KIND_LIST.filter((kind) => lists[kind].data === undefined);
  const failing = KIND_LIST.filter((kind) => lists[kind].isError);
  const read = {
    data: missing.length ? undefined : true, isError: failing.length > 0, error: failing.length ? lists[failing[0]!].error : null,
    refetch: () => Promise.all([...new Set([...missing, ...failing])].map((kind) => lists[kind].refetch())),
  };
  return (
    <Block id="home-waiting" title="Waiting on you" note={<span role="status">{waitingSentence(lists)}</span>}>
      {!ready ? <TableSkeleton /> : (
        <>
          <div className="ahw-failed">
            <QueryGate query={read} what={listOf((missing.length ? missing : failing).map((kind) => KINDS[kind].what), "and")}>{null}</QueryGate>
            {(counts.bookings ?? 0) > 0 && <NamesError members={members} />}
          </div>
          <Worktable items={items} whole={!missing.length}
            item={(props) => <OpenItem {...props} members={members.data} zooms={zoom.data ?? []} />} />
        </>
      )}
    </Block>
  );
}

type ItemProps = Pick<React.ComponentProps<typeof OpenItem>, "item" | "decide" | "heading" | "onBack" | "onNext">;
/** How long an item that opened by itself takes no one-press decision: the second half of a double press comes sooner. */
const SETTLE_MS = 500;

/** The list, the open item and what came of the last decisions. `whole`: every list is in, so none left is nothing waiting. */
function Worktable({ items, whole, item: draw }: { items: WaitingItem[]; whole: boolean; item: (props: ItemProps) => React.ReactNode }) {
  const alone = useBelowLg();
  const [filter, setFilter] = React.useState<Filter>("all");
  const [over, setOver] = React.useState(false);
  const kinds = KIND_LIST.filter((kind) => items.some((i) => i.kind === kind));
  if (filter !== "all" && !kinds.includes(filter)) setFilter("all"); // its last one was decided
  const shown = filter === "all" || !kinds.includes(filter) ? items : items.filter((i) => i.kind === filter);

  // The open item, followed through the list. When it leaves by her own decision, the one that came after it opens. When
  // it leaves any other way (another admin answered it) it stays, with nothing left to press, until she moves on: the
  // next person must never slide under a press that was meant for this one.
  const keys = shown.map((i) => i.key);
  const [at, setAt] = React.useState<{ open: string | null; keys: string[]; item?: WaitingItem }>({ open: keys[0] ?? null, keys, item: shown[0] });
  const [decided, setDecided] = React.useState<ReadonlySet<string>>(new Set());
  const gone = at.open !== null && !!at.item && shown.length > 0 && !decided.has(at.open) && !items.some((i) => i.key === at.open);
  const open = at.open !== null && (gone || keys.includes(at.open)) ? at.open : nextOpen(at.keys, at.open, keys);
  const item = gone ? at.item : shown.find((i) => i.key === open);
  const were = gone ? at.keys : keys; // its place among them, for what comes next
  if (open !== at.open || item !== at.item || were.join() !== at.keys.join()) setAt({ open, keys: were, item });
  if (over && !item) setOver(false); // or the next thing to arrive would open over the page by itself

  const heading = React.useRef<HTMLHeadingElement>(null);
  const table = React.useRef<HTMLDivElement>(null);
  /** Why the open item is about to change: she pressed another, or she decided this one. */
  const landing = React.useRef<"pressed" | "decided" | null>(null);
  /** When the open item last took a decided one's place. */
  const tookOver = React.useRef(-SETTLE_MS);
  const mark = (key: string, sent: boolean) => setDecided((was) => { const now = new Set(was); if (sent) now.add(key); else now.delete(key); return now; });
  const decide = useWaitingDecisions({
    onSend: (key) => { landing.current = "decided"; mark(key, true); },
    onRefuse: (key) => mark(key, false),
    fresh: () => performance.now() - tookOver.current < SETTLE_MS,
  });
  React.useLayoutEffect(() => { if (landing.current === "decided") tookOver.current = performance.now(); }, [open]);
  React.useEffect(() => {
    const why = landing.current;
    landing.current = null;
    if (!why) return;
    return land(heading, why === "pressed");
  }, [open]);
  // Its buttons went with whoever answered it, and the focus with them if it was on one.
  React.useEffect(() => (gone ? land(heading, false) : undefined), [gone]);
  const press = (key: string) => {
    if (alone) setOver(true);
    if (key === open) return heading.current?.focus({ preventScroll: true });
    landing.current = "pressed";
    setAt({ open: key, keys, item: shown.find((i) => i.key === key) });
  };
  const next = () => {
    landing.current = "pressed";
    tookOver.current = performance.now();
    setAt({ open: nextOpen(at.keys, open, keys), keys });
  };
  const onNext = gone ? next : undefined;

  const kept = React.useState(() => new Map<string, unknown>())[0];
  const outcomes = decide.outcomes.length > 0 && (
    <div className="ahw-outcomes">
      {decide.outcomes.map((o) => <OutcomeLine key={o.id} text={o.text} ok={o.ok} className="ahw-outcome flex-nowrap border-ink" onDismiss={() => decide.dismiss(o.id)} />)}
    </div>
  );
  const showOver = alone && over && !!item;
  return (
    <KeptState.Provider value={kept}>
      {item && kinds.length > 1 && (
        <FilterPills<Filter> label="Show" size="sm" scrolls className="ahw-pills" value={filter} onChange={(to) => { setFilter(to); if (gone) setAt({ open: null, keys }); }}
          options={[{ value: "all", label: "All", count: items.length }, ...kinds.map((kind) => ({
            value: kind, label: <><KindMark kind={kind} />{KINDS[kind].label}</>, count: items.filter((i) => i.kind === kind).length,
          }))]} />
      )}
      {(!item || alone) && !showOver && outcomes}
      {!item && whole && <AllDone />}
      {item && (
        <div ref={table} className="ahw-table" data-few={items.length < 4 || undefined}>
          <WaitingList items={shown} open={alone ? null : open} alone={alone} onOpen={press} />
          {!alone && <div className="ahw-pane">{outcomes}<React.Fragment key={item.key}>{draw({ item, decide, heading, onNext })}</React.Fragment></div>}
        </div>
      )}
      <DialogPresence when={showOver && item}>
        {(shownItem) => (
          <DialogShell size="lg" label={`${shownItem.word} from ${shownItem.name}`} onClose={() => setOver(false)} initialFocus={() => heading.current}
            finalFocus={() => table.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(open ?? "")}"]`) ?? table.current?.querySelector<HTMLElement>("[data-row][tabindex='0']") ?? document.querySelector<HTMLElement>("#home-waiting .ahw-outcomes [tabindex]")}>
            <div className="ahw-over">{outcomes}<React.Fragment key={shownItem.key}>{draw({ item: shownItem, decide, heading, onBack: () => setOver(false), onNext })}</React.Fragment></div>
          </DialogShell>
        )}
      </DialogPresence>
    </KeptState.Provider>
  );
}

/**
 * Puts the focus on the heading of the item that just opened: always when she pressed its line, and after a decision
 * only if the button she pressed took the focus with it, never when she is already somewhere else. A question that is
 * still closing holds the page, so it is waited for.
 */
function land(heading: React.RefObject<HTMLHeadingElement | null>, always: boolean) {
  let frame = 0, left = 60;
  const place = () => {
    const at = document.activeElement;
    // With nothing left to open, what came of the last decision is where she lands.
    const target = heading.current ?? document.querySelector<HTMLElement>("#home-waiting .ahw-outcomes [tabindex]");
    if ((!target || document.querySelector("[role=alertdialog]")) && left-- > 0) { frame = requestAnimationFrame(place); return; }
    const lost = !at || at === document.body || !!at.closest(".ahw-outcomes, [role=alertdialog]") || at === heading.current?.closest("[role=dialog]");
    if (!target || !(always || lost)) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "nearest" });
  };
  place();
  return () => cancelAnimationFrame(frame);
}

/** Nothing waits: one finished line, not an empty box. */
const AllDone = () => (
  <p className="ahw-done"><Tick />All done. New applications, messages, reviews, headshot requests and Zoom hosts show up here.</p>
);

/** The worktable's own frame, with its lines and its open item on their way. */
const TableSkeleton = () => (
  <div className="ahw-table ahw-table--wait">
    <div className="ahw-list"><Skeleton count={6} label="Loading what’s waiting…" /></div>
    <div aria-hidden className="ahw-pane"><Skeleton shape="post" count={1} /></div>
  </div>
);
