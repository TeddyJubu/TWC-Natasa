// /admin/mail: the club's mail from Nataša's Gmail (design TWCN-17 §6), laid out as a mail app: the mailboxes, the
// conversations in one, and the one being read, side by side in resizable panes from lg; below it the list, then the
// conversation with Back, and the mailboxes in a drawer. The list is the site's header cache (no bodies, so no preview
// line); a conversation is read live from Gmail as plain text (React escapes it; nothing is linkified, no remote image).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTrigger } from "@ui-sdk/react/drawer";
import { Menu, MenuContent, MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Resizable, ResizableHandle, ResizablePanel } from "@ui-sdk/react/resizable";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { cn, initials, SelectControl } from "@/index";
import { linkClass, primaryButton, ring } from "@/app/layout/app-classes";
import { InlineError } from "@/app/layout/app-ui";
import { askConfirm } from "@/app/layout/confirm";
import { Icon, type IconName } from "@/app/layout/icons";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { postedAgo, postedAt } from "@/features/feed/format";
import {
  mailOverviewQuery, useChangeMail, useConnectGmail, useDisconnectGmail,
  type MailBoxCount, type MailFilter, type MailOrder, type MailOverview, type MailSummary, type MailView,
} from "./queries";
import { CONNECT_OUTCOMES, errorWords } from "./words";
import { namesLine, person } from "./people";
import { MailReader, type Draft } from "./MailReader";
import { ComposeDialog } from "./MailCompose";
import { draftKey, hasWords, type ComposeDraft, type ComposeWhat, type Source } from "./drafts";
import { useBelowXl, useFitToScreen, useNarrow } from "./narrow";
import { shortAddress } from "./senders";
import { ClubMark } from "./ClubMark";

const meta = "text-[13px]/[1.5] text-app-muted";
const when = (iso: string) => (iso ? postedAt(iso) : "");

const BOXES: readonly { view: MailView; label: string; icon: IconName }[] = [
  { view: "inbox", label: "Inbox", icon: "inbox" },
  { view: "starred", label: "Starred", icon: "star" },
  { view: "sent", label: "Sent", icon: "send" },
  { view: "archived", label: "Archived", icon: "archive" },
  { view: "all", label: "All mail", icon: "mails" },
  { view: "spam", label: "Spam", icon: "octagon-alert" },
  { view: "trash", label: "Trash", icon: "trash" },
];
const boxLabel = (view: MailView) => BOXES.find((b) => b.view === view)!.label;
const ORDERS: readonly { value: MailOrder; label: string }[] = [{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }];
type Show = "all" | "unread";

function useConnectOutcome(): string | null {
  const [outcome, setOutcome] = React.useState<string | null>(null);
  React.useEffect(() => {
    const m = /^#gmail-([\w-]+)$/.exec(window.location.hash);
    if (!m || !CONNECT_OUTCOMES[m[1]!]) return;
    setOutcome(CONNECT_OUTCOMES[m[1]!]!);
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);
  return outcome;
}

export function MailPanel() {
  const outcome = useConnectOutcome();
  const [view, setView] = React.useState<MailView>("inbox");
  const [show, setShow] = React.useState<Show>("all");
  const [typed, setTyped] = React.useState("");
  const [q, setQ] = React.useState("");
  const [order, setOrder] = React.useState<MailOrder>("newest");
  const [address, setAddress] = React.useState("");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [compose, setCompose] = React.useState<ComposeWhat | null>(null);
  // Unsent replies live here, by conversation, so reading another one, searching or changing mailbox keeps them; so do
  // a closed Compose's and Forward's. The open editor guards its own words; while they are unsaved it is the one guard
  // (one question on leaving), else this one covers the replies and every other kept draft.
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const [kept, setKept] = React.useState<Record<string, ComposeDraft>>({});
  const [editing, setEditing] = React.useState(false);
  const replying = Object.values(drafts).some((text) => text.trim() !== "");
  const open = compose ? draftKey(compose) : null;
  const keeping = Object.entries(kept).some(([key, draft]) => key !== open && hasWords(draft));
  useUnsavedGuard(!editing && (replying || keeping), keeping && !replying ? "your message" : "your reply");
  React.useEffect(() => {
    const wait = setTimeout(() => setQ(typed.trim()), 400);
    return () => clearTimeout(wait);
  }, [typed]);
  const filter: MailFilter = {
    view, threads: true, ...(q ? { q } : {}), ...(show === "unread" ? { unread: true } : {}), ...(order === "oldest" ? { order } : {}), ...(address ? { address } : {}),
  };
  const overview = useQuery(mailOverviewQuery(filter));
  const data = overview.data;
  const draftFor = (key: string): Draft => ({
    draft: drafts[key] ?? "",
    setDraft: (text) => setDrafts((all) => ({ ...all, [key]: text })),
    clearDraft: (sent) => setDrafts((all) => (all[key] === sent ? { ...all, [key]: "" } : all)),
  });
  const state: MailState = {
    view, show, typed, q, order, address, openId,
    pickView: (next) => { setView(next); setOpenId(null); },
    pickAddress: (next) => { setAddress(next); setOpenId(null); },
    setShow, setTyped, search: () => setQ(typed.trim()), setOrder, open: setOpenId,
    compose: () => setCompose({ kind: "compose" }),
    // Forward is the newest message's, unless a Forward was kept for an earlier one (a reply has come in since): that one
    // opens again, and the dialog names the message it forwards.
    forward: (subject, messages) => {
      const newest = messages.at(-1)!;
      const resume = [...messages].reverse().find((m) => hasWords(kept[draftKey({ kind: "forward", id: m.id })])) ?? newest;
      setCompose({ kind: "forward", subject, ...resume, earlier: resume.id !== newest.id });
    },
    draftFor,
  };
  return (
    <section id="mail" aria-label="Mail" className="flex flex-col gap-3">
      {outcome && <p role="status" className="text-sm text-ink">{outcome}</p>}
      {data === undefined
        ? overview.isError
          ? <InlineError message={errorWords(overview.error)} onRetry={() => void overview.refetch()} />
          : <p role="status" className="py-4 text-sm text-app-muted">Loading mail…</p>
        : !data.connected
          ? <Connect overview={data} />
          : (
            <>
              <Connection overview={data} />
              {overview.isError && <InlineError message={errorWords(overview.error)} onRetry={() => void overview.refetch()} />}
              <MailApp overview={data} state={state} />
            </>
          )}
      {compose && (
        <ComposeDialog key={draftKey(compose)} what={compose} senders={data?.senders ?? []} kept={kept[draftKey(compose)]} onDirty={setEditing} onClose={(keep) => {
          const at = draftKey(compose);
          setKept((all) => {
            const next = { ...all };
            if (keep) next[at] = keep;
            else delete next[at];
            return next;
          });
          setEditing(false);
          setCompose(null);
        }} />
      )}
    </section>
  );
}

/** `address`: the one club address the list is narrowed to, "" for all of them. */
type MailState = {
  view: MailView; show: Show; typed: string; q: string; order: MailOrder; address: string; openId: string | null;
  pickView: (view: MailView) => void; pickAddress: (address: string) => void; setShow: (show: Show) => void; setTyped: (typed: string) => void; search: () => void;
  setOrder: (order: MailOrder) => void; open: (id: string | null) => void; compose: () => void;
  forward: (subject: string, messages: Source[]) => void; draftFor: (key: string) => Draft;
};

function Connect({ overview }: { overview: MailOverview }) {
  const connect = useConnectGmail();
  return (
    <div className="flex flex-col gap-3 border-t border-ink py-4 text-[15px] text-ink">
      <p>{overview.error === "disconnected"
        ? `Gmail is disconnected (the permission was removed, or the Google password changed). Connect ${overview.account} again to see the club’s mail here.`
        : `Connect ${overview.account} to see the club’s mail here. Only mail to or from the club’s addresses ever reaches this site.`}</p>
      <p className="twc-hint">Google asks the account’s owner to sign in and allow it; it says the app isn’t verified (it is the club’s own). Choose Advanced, then continue.</p>
      {connect.isError && <p role="alert" className="text-sm text-danger">{errorWords(connect.error)}</p>}
      <div><button type="button" className={primaryButton} disabled={connect.isPending} onClick={() => connect.mutate()}>{connect.isPending ? "Opening Google…" : "Connect Gmail"}</button></div>
    </div>
  );
}

/** The account, how far the copy has got and Disconnect; below lg only the status, the rest in the Mailboxes drawer. */
function Connection({ overview }: { overview: MailOverview }) {
  const narrow = useNarrow();
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-balance", meta)}>
      {!narrow && <span className="font-medium text-ink">{overview.account}</span>}
      <span role="status">{overview.fetching
        ? overview.fetching.total === null
          ? "Fetching the club’s mail from Gmail…"
          : `Fetching the club’s mail from Gmail: ${overview.fetching.done} of ${overview.fetching.total} so far. Gmail lets the site read a few a second; the rest appear as they arrive.`
        : overview.syncedAt ? `In step with Gmail as of ${when(overview.syncedAt)}` : "Reading the club’s mail from Gmail…"}</span>
      {overview.error && <span role="status" className="text-danger">The last look at Gmail failed; it tries again every minute.</span>}
      {!narrow && <Disconnect />}
    </div>
  );
}

function Disconnect() {
  const disconnect = useDisconnectGmail();
  return (
    <>
      <button type="button" className={cn(linkClass, "inline-flex min-h-11 items-center lg:min-h-0")} disabled={disconnect.isPending} onClick={() => {
        void askConfirm("Disconnect Gmail? The site stops reading the club’s mail and forgets what it kept. Gmail itself keeps everything.", "Disconnect", true)
          .then((yes) => { if (yes) disconnect.mutate(); });
      }}>Disconnect Gmail</button>
      {disconnect.isError && <span role="alert" className="text-danger">{errorWords(disconnect.error)}</span>}
    </>
  );
}

const handle = cn(
  "relative w-px shrink-0 bg-air-line transition-colors duration-150 motion-reduce:transition-none",
  "data-[hovering]:bg-ink data-[dragging]:bg-ink focus-visible:bg-ink focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-app-accent",
);

const fitted = "h-[calc(100dvh_-_var(--mail-top,8rem)_-_1rem)] min-h-[34rem] border-y border-ink bg-air-paper";

function MailApp({ overview, state }: { overview: MailOverview; state: MailState }) {
  const narrow = useNarrow();
  const single = useBelowXl() || narrow;
  const back = React.useRef<string | null>(null);
  const fit = useFitToScreen<HTMLDivElement>(narrow ? "narrow" : single ? "single" : "three");
  const open = state.openId ? overview.messages.find((m) => m.id === state.openId) : undefined;
  const reader = state.openId
    ? <MailReader key={state.openId} id={state.openId} row={open} draftFor={state.draftFor} onForward={state.forward} onClose={() => state.open(null)} />
    : null;
  if (single) {
    // Below xl the panes would squeeze the conversation under 400px: the list and the conversation take turns, in
    // one pane sized to the screen from lg (on a phone the page itself scrolls).
    return (
      <div ref={fit} className={narrow ? "flex flex-col border-t border-ink" : cn("flex flex-col", fitted)}>
        {state.openId
          ? <><BackButton label={boxLabel(state.view)} onBack={() => { back.current = state.openId; state.open(null); }} />{reader}</>
          : <ListPane overview={overview} state={state} focusRow={back} lead={<MailboxDrawer overview={overview} state={state} />} />}
      </div>
    );
  }
  const reading = reader ?? <Empty icon="mail" title="No message selected" line="Choose a conversation to read it here." />;
  return (
    <div ref={fit} className={fitted}>
      <Resizable autoSaveId="twc-admin-mail" className="h-full">
        <ResizablePanel id="mail-boxes" defaultSize={17} minSize="176px" maxSize="300px" collapsible collapsedSize="64px" className="group/nav min-w-0 overflow-y-auto bg-sb-ground">
          <MailboxNav overview={overview} state={state} />
        </ResizablePanel>
        <ResizableHandle aria-label="Resize mailboxes" className={handle} />
        <ResizablePanel id="mail-list" defaultSize={31} minSize="264px" className="flex min-w-0 flex-col">
          <ListPane overview={overview} state={state} focusRow={back} />
        </ResizablePanel>
        <ResizableHandle aria-label="Resize the list" className={handle} />
        <ResizablePanel id="mail-reader" minSize="320px" className="flex min-w-0 flex-col">
          {reading}
        </ResizablePanel>
      </Resizable>
    </div>
  );
}

function BackButton({ label, onBack }: { label: string; onBack: () => void }) {
  const ref = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="border-b border-air-rule px-1 py-1 max-lg:px-0">
      <button ref={ref} type="button" onClick={onBack} className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-ink hover:bg-air-tint max-lg:-ml-1 max-lg:pl-0", ring)}>
        <Icon name="chevron-left" className="size-4.5" /><span className="sr-only">Back to </span>{label}
      </button>
    </div>
  );
}

function Empty({ icon, title, line }: { icon: IconName; title: string; line: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <Icon name={icon} className="size-9 text-air-line" />
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="text-[13px] text-app-muted">{line}</p>
    </div>
  );
}

function MailboxNav({ overview, state, onPicked }: { overview: MailOverview; state: MailState; onPicked?: () => void }) {
  return (
    <div className="flex flex-col">
      <div className="p-3 group-data-[collapsed]/nav:px-2">
        <button type="button" onClick={() => { onPicked?.(); state.compose(); }} title="Compose"
          className={cn(primaryButton, "w-full min-h-11 lg:min-h-9 group-data-[collapsed]/nav:px-0")}>
          <Icon name="square-pen" className="size-4" /><span className="group-data-[collapsed]/nav:sr-only">Compose</span>
        </button>
      </div>
      <p aria-hidden className="air-lbl border-t border-air-rule px-4 pt-3 group-data-[collapsed]/nav:invisible">Mailboxes</p>
      <nav aria-label="Mailboxes">
        <ul className="flex flex-col pb-3">
          {BOXES.map((b) => (
            <li key={b.view}>
              <BoxButton box={b} count={overview.counts[b.view]} here={state.view === b.view} onPick={() => { state.pickView(b.view); onPicked?.(); }} />
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

function BoxButton({ box, count, here, onPick }: { box: (typeof BOXES)[number]; count: MailBoxCount | undefined; here: boolean; onPick: () => void }) {
  const unread = count?.unread ?? 0;
  return (
    <button type="button" onClick={onPick} aria-current={here ? "true" : undefined} title={box.label}
      className={cn(
        "relative flex min-h-11 w-full items-center gap-3 pr-3 pl-4 text-left text-sm/[1.3] transition-colors duration-150 motion-reduce:transition-none lg:min-h-9",
        "before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:bg-ink before:opacity-0 group-data-[collapsed]/nav:justify-center group-data-[collapsed]/nav:px-0",
        here ? "bg-air-tint font-semibold text-ink before:opacity-100" : "font-medium text-app-muted hover:bg-air-sky hover:text-ink", ring,
        "focus-visible:-outline-offset-2",
      )}>
      <Icon name={box.icon} className="size-4" />
      <span className="flex-1 truncate group-data-[collapsed]/nav:sr-only">{box.label}</span>
      {unread > 0 && (
        <span className="text-xs font-semibold text-ink tabular-nums group-data-[collapsed]/nav:sr-only">
          <span aria-hidden>{unread}</span><span className="sr-only">, {unread} unread</span>
        </span>
      )}
    </button>
  );
}

function MailboxDrawer({ overview, state }: { overview: MailOverview; state: MailState }) {
  const [open, setOpen] = React.useState(false);
  const narrow = useNarrow();
  return (
    <Drawer side="left" open={open} onOpenChange={setOpen}>
      <DrawerTrigger aria-label="Mailboxes" className={cn("grid size-11 shrink-0 place-items-center rounded-full text-ink hover:bg-air-tint", ring)}>
        <Icon name="menu" className="size-5" />
      </DrawerTrigger>
      <DrawerBackdrop className="fixed inset-0 bg-black/40" />
      <DrawerContent aria-label="Mailboxes" className="h-dvh w-[min(18rem,85vw)] overflow-y-auto bg-sb-ground text-ink shadow-[1.5px_0_0_var(--color-ink)]">
        <div className="flex items-center justify-between gap-2 border-b border-ink px-4 py-3">
          <p className="font-display text-2xl/none">Mail</p>
          <DrawerClose aria-label="Close mailboxes" className={cn("air-icon-btn shrink-0 text-ink", ring)}>
            <Icon name="x" className="size-5" />
          </DrawerClose>
        </div>
        <MailboxNav overview={overview} state={state} onPicked={() => setOpen(false)} />
        {narrow && (
          <div className={cn("flex flex-col gap-1 border-t border-air-rule px-4 py-3", meta)}>
            <span className="font-medium break-all text-ink">{overview.account}</span>
            <p>Only mail to or from the club’s addresses shows here.</p>
            <div className="flex flex-col items-start gap-1"><Disconnect /></div>
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

const tabClass = (current: boolean) => cn(
  "inline-flex min-h-11 items-center rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none lg:min-h-8",
  current ? "bg-ink text-app" : "text-ink hover:bg-air-tint", ring,
);

function ListPane({ overview, state, focusRow, lead }: { overview: MailOverview; state: MailState; focusRow: React.RefObject<string | null>; lead?: React.ReactNode }) {
  const unread = overview.counts[state.view]?.unread ?? 0;
  const title = boxLabel(state.view);
  const list = <MailList overview={overview} state={state} focusRow={focusRow} />;
  return (
    <Tabs value={state.show} onValueChange={(next) => { if (next) state.setShow(next as Show); }} className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-air-rule px-4 py-3 max-lg:gap-x-1.5 max-lg:px-0">
        {lead}
        <h2 className="min-w-0 flex-1 truncate font-display text-[26px]/[1.1] text-ink">{title}</h2>
        <TabsList aria-label="Show" className="flex gap-0.5 rounded-full p-0.5 shadow-[inset_0_0_0_1.5px_var(--color-ink)]">
          <TabsTab value="all" className={tabClass(state.show === "all")}>All</TabsTab>
          <TabsTab value="unread" className={tabClass(state.show === "unread")}>Unread{unread > 0 ? ` (${unread})` : ""}</TabsTab>
        </TabsList>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-air-rule px-4 py-3 max-lg:px-0">
        <form role="search" className="relative min-w-28 flex-1 max-lg:min-w-36 max-sm:grow-[99]" onSubmit={(e) => { e.preventDefault(); state.search(); }}>
          <label htmlFor="mail-search" className="sr-only">Search the club’s mail</label>
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-app-muted" />
          <input id="mail-search" type="search" value={state.typed} maxLength={200} autoComplete="off" placeholder="Search mail"
            onChange={(e) => state.setTyped(e.currentTarget.value)}
            className={cn("h-11 w-full rounded-full bg-air-paper pr-3 pl-9.5 text-base text-ink shadow-[inset_0_0_0_1.5px_var(--color-ink)] placeholder:text-app-muted lg:h-9 lg:pr-4 lg:pl-10 lg:text-sm", ring)} />
        </form>
        <div className="ml-auto flex min-w-0 items-center gap-2 max-sm:grow">
          {overview.club.length > 1 && <AddressPicker club={overview.club} address={state.address} onPick={state.pickAddress} />}
          <SortMenu order={state.order} onOrder={state.setOrder} />
        </div>
      </div>
      <TabsPanel value="all" className="flex min-h-0 flex-1 flex-col">{state.show === "all" && list}</TabsPanel>
      <TabsPanel value="unread" className="flex min-h-0 flex-1 flex-col">{state.show === "unread" && list}</TabsPanel>
    </Tabs>
  );
}

/** Narrows the list to one of the club's addresses (its mail: that address in From, To or Cc), or shows them all. */
function AddressPicker({ club, address, onPick }: { club: readonly string[]; address: string; onPick: (address: string) => void }) {
  return (
    <SelectControl aria-label="Club address" value={address || ALL_ADDRESSES} onValueChange={(next) => onPick(next === ALL_ADDRESSES ? "" : next)}
      icon={(a) => (a === ALL_ADDRESSES ? null : <ClubMark address={a} />)}
      className={cn("h-11 max-w-48 min-w-0 shrink-0 rounded-full max-sm:max-w-none max-sm:shrink max-sm:grow max-sm:justify-between bg-air-paper px-4 text-[13px] font-semibold text-ink shadow-[inset_0_0_0_1.5px_var(--color-ink)] hover:bg-air-tint lg:h-9 [&>span]:min-w-0 [&>span]:truncate", ring)}>
      <option value={ALL_ADDRESSES}>All addresses</option>
      {club.map((a) => <option key={a} value={a}>{shortAddress(a, club)}</option>)}
    </SelectControl>
  );
}
const ALL_ADDRESSES = "all";

function SortMenu({ order, onOrder }: { order: MailOrder; onOrder: (order: MailOrder) => void }) {
  const label = ORDERS.find((o) => o.value === order)!.label;
  return (
    <Menu>
      <MenuTrigger aria-label={`Sort: ${label}`} title="Sort" className={cn("grid size-11 shrink-0 place-items-center rounded-full text-ink shadow-[inset_0_0_0_1.5px_var(--color-ink)] hover:bg-air-tint lg:size-9", ring)}>
        <Icon name="arrow-up-down" className="size-4" />
      </MenuTrigger>
      <MenuContent align="end" sideOffset={6} className="z-30 min-w-48 bg-air-paper text-sm text-ink shadow-air-menu">
        <MenuRadioGroup value={order} onValueChange={(next) => onOrder(next as MailOrder)}>
          {ORDERS.map((o) => (
            <MenuRadioItem key={o.value} value={o.value} closeOnSelect className="flex min-h-11 cursor-default items-center gap-2.5 border-t border-air-rule px-4 outline-none first:border-0 data-[highlighted]:bg-air-sky lg:min-h-10">
              <span className="grid size-4 place-items-center"><MenuItemIndicator><Icon name="check" className="size-4" /></MenuItemIndicator></span>
              {o.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function MailList({ overview, state, focusRow }: { overview: MailOverview; state: MailState; focusRow: React.RefObject<string | null> }) {
  const list = React.useRef<HTMLUListElement>(null);
  const [focused, setFocused] = React.useState<string | null>(null);
  const star = useChangeMail();
  const rows = overview.messages;
  const has = (id: string | null) => !!id && rows.some((m) => m.id === id);
  const stop = has(focused) ? focused : has(state.openId) ? state.openId : rows[0]?.id;
  React.useEffect(() => {
    const id = focusRow.current;
    if (!id) return;
    focusRow.current = null;
    list.current?.querySelector<HTMLButtonElement>(`button[data-row="${CSS.escape(id)}"]`)?.focus();
  }, [focusRow]);
  if (rows.length === 0) {
    return <Empty icon="inbox" title="No messages" line={state.q ? `Nothing here matches “${state.q}”.` : overview.fetching ? "Still bringing the mail in from Gmail…" : state.address ? `Nothing for ${state.address} here.` : state.show === "unread" ? "Nothing unread here." : "This mailbox is empty."} />;
  }
  const move = (e: React.KeyboardEvent) => {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>("button[data-row]") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, to))]?.focus();
  };
  return (
    <div className="min-h-0 flex-1 lg:overflow-y-auto">
      <ul ref={list} aria-label={`Conversations in ${boxLabel(state.view)}`} onKeyDown={move}>
        {rows.map((m) => (
          <MailRow key={m.id} message={m} view={state.view} selected={state.openId === m.id} tabbable={stop === m.id}
            onFocus={() => setFocused(m.id)} onOpen={() => state.open(m.id)}
            onStar={m.spam || m.trash ? undefined : () => star.mutate({ id: m.id, action: m.starred ? "unstar" : "star", thread: true })} />
        ))}
      </ul>
      {star.isError && <p role="alert" className="px-4 py-3 text-sm text-danger">{errorWords(star.error)}</p>}
      {overview.more && (
        <p className="border-t border-air-rule px-4 py-4 text-[13px] text-app-muted">
          {state.order === "oldest" ? `Showing the oldest ${rows.length}. Search to find newer mail.` : `Showing the newest ${rows.length}. Search to find older mail.`}
        </p>
      )}
    </div>
  );
}

function MailRow({ message: m, view, selected, tabbable, onFocus, onOpen, onStar }: {
  message: MailSummary; view: MailView; selected: boolean; tabbable: boolean; onFocus: () => void; onOpen: () => void; onStar?: () => void;
}) {
  const toThem = view === "sent" || (m.sent && !m.inbox);
  const who = toThem ? namesLine(m.to) : person(m.from).name;
  const face = toThem ? person(m.to).name : who;
  return (
    <li className={cn(
      "relative border-b border-air-rule before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-ink",
      selected ? "bg-air-tint before:opacity-100" : "before:opacity-0 hover:bg-air-sky",
    )}>
      <button type="button" data-row={m.id} tabIndex={tabbable ? 0 : -1} aria-current={selected ? "true" : undefined} onFocus={onFocus} onClick={onOpen}
        className={cn("flex w-full items-start gap-3 py-3 pr-12 pl-4 text-left max-lg:pr-9 max-lg:pl-0", ring, "focus-visible:-outline-offset-2")}>
        <span aria-hidden className="air-avatar">{initials(face)}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-sm text-ink", m.unread ? "font-semibold" : "font-normal")}>
              {m.unread && <span className="sr-only">Unread, </span>}{toThem && <span className="text-app-muted">To: </span>}{who}
            </span>
            <time dateTime={m.at} title={when(m.at)} className="shrink-0 text-xs text-app-muted tabular-nums">{m.at ? postedAgo(m.at) : ""}</time>
          </span>
          <span className={cn("flex min-w-0 items-center gap-1.5 text-[13px]", m.unread ? "font-semibold text-ink" : "text-app-muted")}>
            <span className="truncate">{m.subject}</span>
            {m.threadCount > 1 && <span className="shrink-0 font-normal text-app-muted">({m.threadCount})<span className="sr-only"> messages</span></span>}
            {m.attachments && <><Icon name="paperclip" className="size-3.5 text-app-muted" /><span className="sr-only">, with attachments</span></>}
          </span>
        </span>
      </button>
      {onStar && (
        <button type="button" tabIndex={-1} aria-label="Star" aria-pressed={m.starred} onClick={onStar} title={m.starred ? "Unstar" : "Star"}
          className={cn("absolute top-1.5 right-1.5 grid size-11 place-items-center rounded-full hover:bg-air-sky max-lg:-right-3.5 lg:size-9", m.starred ? "text-ink" : "text-app-muted", ring)}>
          <Icon name="star" className={cn("size-4", m.starred && "fill-current")} />
        </button>
      )}
    </li>
  );
}
