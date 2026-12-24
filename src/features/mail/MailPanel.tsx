// /admin/mail: the club's mail from Nataša's Gmail (design TWCN-17 §6), laid out as a mail app: the mailboxes, the
// conversations in one, and the one being read, side by side in resizable panes from lg; below it the list, then the
// conversation with Back, and the mailboxes in a drawer. The list is the site's header cache (no bodies, so no preview
// line); a conversation is read live from Gmail as plain text (React escapes it; nothing is linkified, no remote image).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Resizable, ResizableHandle, ResizablePanel } from "@ui-sdk/react/resizable";
import { cn } from "@/index";
import {
  Avatar, BackButton, Button, Count, DialogPresence, Drawer, Empty, FormAlert, Icon, IconButton, LoadError, Menu, MenuChoice, MenuPanel, MenuRadioGroup, MenuTrigger,
  Notice, QueryGate, SearchField, Select, Tab, TabList, TabPanel, Tabs, TextButton, Changing, type IconName,
} from "@/ui";
import { useSlide } from "@/ui/slide";
import { ring } from "@/app/layout/app-classes";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { useOpenMessage } from "@/features/eve/page-now";
import { postedAgo, postedAt } from "@/features/feed/format";
import {
  mailOverviewQuery, useChangeMail, useConnectGmail, useDisconnectGmail,
  type MailBoxCount, type MailFilter, type MailOrder, type MailOverview, type MailSummary, type MailView,
} from "./queries";
import { CONNECT_OUTCOMES, errorWords } from "./words";
import { namesLine, person } from "./people";
import { MailReader, type Draft } from "./MailReader";
import { ComposeDialog } from "./MailCompose";
import { draftKey, hasWords, takeReplyDraft, type ComposeDraft, type ComposeWhat, type Source } from "./drafts";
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

/** `message`: the `?message=<id>` address opens that message (and a reply draft handed over by Eve's card fills its composer). */
export function MailPanel({ message }: { message?: string } = {}) {
  const outcome = useConnectOutcome();
  const [view, setView] = React.useState<MailView>("inbox");
  const [show, setShow] = React.useState<Show>("all");
  const [typed, setTyped] = React.useState("");
  const [q, setQ] = React.useState("");
  const [order, setOrder] = React.useState<MailOrder>("newest");
  const [address, setAddress] = React.useState("");
  const [openId, setOpenId] = React.useState<string | null>(message ?? null);
  const [pendingDraft, setPendingDraft] = React.useState<{ id: string; text: string } | null>(null);
  useOpenMessage(openId);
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
  React.useEffect(() => {
    if (!message) return;
    setOpenId(message);
    const text = takeReplyDraft(message);
    if (text !== null) setPendingDraft({ id: message, text });
  }, [message]);
  const overview = useQuery(mailOverviewQuery(filter));
  // A choice that failed (a search, a mailbox) keeps the app as it was, search box and all: only the list says so, with
  // its Try again, until this same choice answers.
  const [last, setLast] = React.useState<MailOverview>();
  if (overview.data && overview.data !== last) setLast(overview.data);
  const data = overview.data ?? last;
  const asked = JSON.stringify(filter);
  const [failed, setFailed] = React.useState<{ on: string; error: unknown } | null>(null);
  const answered = overview.data !== undefined && !overview.isPlaceholderData;
  if (overview.isError && !answered && (failed?.on !== asked || failed.error !== overview.error)) setFailed({ on: asked, error: overview.error });
  else if (failed && (answered || failed.on !== asked)) setFailed(null);
  const listFailed = failed?.on === asked && data !== undefined;
  const draftFor = (key: string): Draft => ({
    draft: drafts[key] ?? "",
    setDraft: (text) => setDrafts((all) => ({ ...all, [key]: text })),
    clearDraft: (sent) => setDrafts((all) => (all[key] === sent ? { ...all, [key]: "" } : all)),
  });
  const state: MailState = {
    view, show, typed, q, order, address, openId, searching: typed.trim() !== q || (!!q && overview.isFetching), waiting: overview.isPlaceholderData,
    failed: listFailed ? { error: failed.error, retry: () => overview.refetch() } : null,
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
    draftFor, pendingDraft, clearPendingDraft: () => setPendingDraft(null),
  };
  return (
    <section id="mail" aria-label="Mail" className="flex flex-col gap-3">
      {outcome && <Notice role="status" icon="mail">{outcome}</Notice>}
      <QueryGate query={{ data, isError: overview.isError && !listFailed, error: overview.error, refetch: overview.refetch }} what="mail" problem={overview.isError ? errorWords(overview.error) : undefined}>
        {(mail) => !mail.connected
          ? <Connect overview={mail} />
          : <><Connection overview={mail} /><MailApp overview={mail} state={state} /></>}
      </QueryGate>
      <DialogPresence when={compose}>
        {(what) => (
          <ComposeDialog key={draftKey(what)} what={what} senders={data?.senders ?? []} kept={kept[draftKey(what)]} onDirty={setEditing} onClose={(keep) => {
            const at = draftKey(what);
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
      </DialogPresence>
    </section>
  );
}

/** `address`: the one club address the list is narrowed to, "" for all of them. */
type MailState = {
  view: MailView; show: Show; typed: string; q: string; order: MailOrder; address: string; openId: string | null;
  /** A search typed and not yet answered. */
  searching: boolean;
  /** Another mailbox, tab or order was chosen and the list on show is still the last one's. */
  waiting: boolean;
  /** What was chosen last couldn't be read. */
  failed: { error: unknown; retry: () => unknown } | null;
  pickView: (view: MailView) => void; pickAddress: (address: string) => void; setShow: (show: Show) => void; setTyped: (typed: string) => void; search: () => void;
  setOrder: (order: MailOrder) => void; open: (id: string | null) => void; compose: () => void;
  forward: (subject: string, messages: Source[]) => void; draftFor: (key: string) => Draft;
  pendingDraft: { id: string; text: string } | null; clearPendingDraft: () => void;
};

function Connect({ overview }: { overview: MailOverview }) {
  const connect = useConnectGmail();
  return (
    <div className="flex flex-col gap-3 border-t border-ink py-4 text-[15px] text-ink">
      <p>{overview.error === "disconnected"
        ? `Gmail is disconnected (the permission was removed, or the Google password changed). Connect ${overview.account} again to see the club’s mail here.`
        : `Connect ${overview.account} to see the club’s mail here. Only mail to or from the club’s addresses ever reaches this site.`}</p>
      <p className="twc-hint">Google asks the account’s owner to sign in and allow it; it says the app isn’t verified (it is the club’s own). Choose Advanced, then continue.</p>
      {connect.isError && <FormAlert>{errorWords(connect.error)}</FormAlert>}
      <div><Button size="compact" busy={connect.isPending} busyLabel="Opening Google…" onClick={() => connect.mutate()}>Connect Gmail</Button></div>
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
      <TextButton className="inline-flex min-h-11 items-center lg:min-h-0" aria-disabled={disconnect.isPending || undefined} aria-busy={disconnect.isPending || undefined} onClick={() => {
        if (disconnect.isPending) return;
        void askConfirm("Disconnect Gmail? The site stops reading the club’s mail and forgets what it kept. Gmail itself keeps everything.", "Disconnect", true)
          .then((yes) => { if (yes) disconnect.mutate(); });
      }}>{disconnect.isPending ? "Disconnecting…" : "Disconnect Gmail"}</TextButton>
      {disconnect.isError && <span role="alert" className="text-danger">{errorWords(disconnect.error)}</span>}
    </>
  );
}

const handle = "mail-handle";

const fitted = "h-[calc(100dvh_-_var(--mail-top,8rem)_-_1rem)] min-h-[34rem] border border-ink bg-air-paper";

function MailApp({ overview, state }: { overview: MailOverview; state: MailState }) {
  const narrow = useNarrow();
  const single = useBelowXl() || narrow;
  const back = React.useRef<string | null>(null);
  const fit = useFitToScreen<HTMLDivElement>(narrow ? "narrow" : single ? "single" : "three");
  const open = state.openId ? overview.messages.find((m) => m.id === state.openId) : undefined;
  // Leaving a conversation puts the focus back on its row (MailList).
  const leave = () => { back.current = state.openId; state.open(null); };
  const reader = state.openId
    ? <MailReader key={state.openId} id={state.openId} row={open} draftFor={state.draftFor} pendingDraft={state.pendingDraft} onPendingDraft={state.clearPendingDraft}
        onForward={state.forward} onClose={leave} />
    : null;
  if (single) {
    // Below xl the panes would squeeze the conversation under 400px: the list and the conversation take turns, in
    // one pane sized to the screen from lg (on a phone the page itself scrolls).
    return (
      <div ref={fit} className={narrow ? "flex flex-col border-t border-ink" : cn("flex flex-col", fitted)}>
        {state.openId
          ? <><BackRow label={boxLabel(state.view)} onBack={leave} />{reader}</>
          : <ListPane overview={overview} state={state} focusRow={back} lead={<MailboxDrawer overview={overview} state={state} />} />}
      </div>
    );
  }
  const reading = reader ?? <Nothing icon="mail" title="No message selected" line="Choose a conversation to read it here." />;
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

function BackRow({ label, onBack }: { label: string; onBack: () => void }) {
  const ref = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="px-1 pt-1 max-lg:px-0">
      <BackButton ref={ref} onClick={onBack} className="px-3 max-lg:px-0"><span><span className="sr-only">Back to </span>{label}</span></BackButton>
    </div>
  );
}

/** A pane with nothing in it: the library's empty box, in the middle of the pane. */
function Nothing({ icon, title, line }: { icon: IconName; title: string; line: string }) {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12 max-lg:px-0 max-lg:py-6">
      <Empty icon={icon} title={title} className="w-full max-w-sm">{line}</Empty>
    </div>
  );
}

function MailboxNav({ overview, state, onPicked }: { overview: MailOverview; state: MailState; onPicked?: () => void }) {
  const boxes = React.useRef<HTMLElement>(null);
  useSlide(boxes);
  return (
    <div className="flex flex-col">
      <div className="flex items-center border-b border-air-rule p-3 group-data-[collapsed]/nav:px-2 lg:h-14 lg:py-0">
        <Button size="compact" onClick={() => { onPicked?.(); state.compose(); }} title="Compose" className="w-full group-data-[collapsed]/nav:px-0">
          <Icon name="square-pen" className="size-4" /><span className="group-data-[collapsed]/nav:sr-only">Compose</span>
        </Button>
      </div>
      <p aria-hidden className="air-lbl px-5 pt-4 pb-2 group-data-[collapsed]/nav:invisible">Mailboxes</p>
      <nav ref={boxes} aria-label="Mailboxes" className="mail-boxes ui-slides">
        <ul className="flex flex-col gap-0.5 px-2 pb-3">
          {BOXES.map((b) => (
            <li key={b.view}>
              <BoxButton box={b} count={overview.counts[b.view]} here={state.view === b.view} onPick={() => { state.pickView(b.view); onPicked?.(); }} />
            </li>
          ))}
        </ul>
        <span aria-hidden className="ui-slide" />
      </nav>
    </div>
  );
}

function BoxButton({ box, count, here, onPick }: { box: (typeof BOXES)[number]; count: MailBoxCount | undefined; here: boolean; onPick: () => void }) {
  const unread = count?.unread ?? 0;
  return (
    // eslint-disable-next-line no-restricted-syntax -- a mailbox in the mail's folder list
    <button type="button" onClick={onPick} aria-current={here ? "true" : undefined} title={box.label}
      className={cn(
        "mail-box flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm/[1.3] lg:min-h-9 group-data-[collapsed]/nav:justify-center group-data-[collapsed]/nav:px-0",
        here ? "font-semibold text-ink" : "font-medium text-app-muted", ring,
        "focus-visible:-outline-offset-2",
      )}>
      <Icon name={box.icon} className="size-4" />
      <span className="flex-1 truncate group-data-[collapsed]/nav:sr-only">{box.label}</span>
      {unread > 0 && (
        <span className="group-data-[collapsed]/nav:sr-only">
          <Count value={unread} size="sm" tone={box.view === "inbox" ? "ok" : "quiet"} /><span className="sr-only">, {unread} unread</span>
        </span>
      )}
    </button>
  );
}

function MailboxDrawer({ overview, state }: { overview: MailOverview; state: MailState }) {
  const [open, setOpen] = React.useState(false);
  const narrow = useNarrow();
  return (
    <Drawer
      open={open} onOpenChange={setOpen} label="Mailboxes" closeLabel="Close mailboxes" head={<p className="font-display text-2xl/none">Mail</p>}
      trigger={<IconButton label="Mailboxes" look="plain"><Icon name="menu" className="size-5" /></IconButton>}
    >
      <MailboxNav overview={overview} state={state} onPicked={() => setOpen(false)} />
      {narrow && (
        <div className={cn("flex flex-col gap-1 border-t border-air-rule px-4 py-3", meta)}>
          <span className="font-medium break-all text-ink">{overview.account}</span>
          <p>Only mail to or from the club’s addresses shows here.</p>
          <div className="flex flex-col items-start gap-1"><Disconnect /></div>
        </div>
      )}
    </Drawer>
  );
}

const LIST_HEADING = "mail-list-heading";

function ListPane({ overview, state, focusRow, lead }: { overview: MailOverview; state: MailState; focusRow: React.RefObject<string | null>; lead?: React.ReactNode }) {
  const unread = overview.counts[state.view]?.unread ?? 0;
  const title = boxLabel(state.view);
  const list = <MailList overview={overview} state={state} focusRow={focusRow} />;
  return (
    <Tabs value={state.show} onChange={state.setShow} className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-air-rule px-4 py-2 max-lg:gap-x-1.5 max-lg:px-0 lg:h-14 lg:flex-nowrap">
        {lead}
        <h2 id={LIST_HEADING} tabIndex={-1} className="min-w-0 flex-1 truncate font-display text-[24px]/[1.2] text-ink outline-none">{title}</h2>
        <TabList label="Show" size="compact">
          <Tab value="all">All</Tab>
          <Tab value="unread" label={unread > 0 ? `Unread (${unread})` : undefined}>Unread{unread > 0 && <>{" ("}<Changing value={unread} roll>{unread}</Changing>)</>}</Tab>
        </TabList>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-3 pt-3 pb-2 max-lg:px-0">
        <form role="search" className="min-w-40 flex-1 grow-[99]" onSubmit={(e) => { e.preventDefault(); state.search(); }}>
          <SearchField id="mail-search" aria-label="Search the club’s mail" soft value={state.typed} onValue={state.setTyped} busy={state.searching}
            maxLength={200} placeholder="Search mail" />
        </form>
        <SortMenu order={state.order} onOrder={state.setOrder} />
        {overview.club.length > 1 && <AddressPicker club={overview.club} address={state.address} onPick={state.pickAddress} />}
      </div>
      <TabPanel value="all" className="flex min-h-0 flex-1 flex-col">{state.show === "all" && list}</TabPanel>
      <TabPanel value="unread" className="flex min-h-0 flex-1 flex-col">{state.show === "unread" && list}</TabPanel>
    </Tabs>
  );
}

/** Narrows the list to one of the club's addresses (its mail: that address in From, To or Cc), or shows them all. */
function AddressPicker({ club, address, onPick }: { club: readonly string[]; address: string; onPick: (address: string) => void }) {
  return (
    <Select soft aria-label="Club address" value={address || ALL_ADDRESSES} onValueChange={(next) => onPick(next === ALL_ADDRESSES ? "" : next)}
      icon={(a) => (a === ALL_ADDRESSES ? null : <ClubMark address={a} />)}
      className="w-auto min-w-40 grow">
      <option value={ALL_ADDRESSES}>All addresses</option>
      {club.map((a) => <option key={a} value={a}>{shortAddress(a, club)}</option>)}
    </Select>
  );
}
const ALL_ADDRESSES = "all";

function SortMenu({ order, onOrder }: { order: MailOrder; onOrder: (order: MailOrder) => void }) {
  const label = ORDERS.find((o) => o.value === order)!.label;
  return (
    <Menu>
      <MenuTrigger render={<IconButton label={`Sort: ${label}`} title="Sort" look="plain"><Icon name="arrow-up-down" className="size-4" /></IconButton>} />
      <MenuPanel>
        <MenuRadioGroup value={order} onValueChange={(next) => onOrder(next as MailOrder)}>
          {ORDERS.map((o) => <MenuChoice key={o.value} value={o.value}>{o.label}</MenuChoice>)}
        </MenuRadioGroup>
      </MenuPanel>
    </Menu>
  );
}

function MailList({ overview, state, focusRow }: { overview: MailOverview; state: MailState; focusRow: React.RefObject<string | null> }) {
  const list = React.useRef<HTMLUListElement>(null);
  const [focused, setFocused] = React.useState<string | null>(null);
  const star = useChangeMail();
  const rows = overview.messages;
  // The list is drawn anew, and its rows arrive, once another mailbox, tab, order or address has answered; the minute's
  // own refresh keeps the rows (and the focus) as they are.
  const chosen = [state.view, state.show, state.order, state.address].join("|");
  const [landed, setLanded] = React.useState(chosen);
  if (!state.waiting && landed !== chosen) setLanded(chosen);
  const has = (id: string | null) => !!id && rows.some((m) => m.id === id);
  const stop = has(focused) ? focused : has(state.openId) ? state.openId : rows[0]?.id;
  React.useEffect(() => {
    const id = focusRow.current;
    if (!id) return;
    focusRow.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return; // she has moved on meanwhile
    // Her row, else (read since, so gone from Unread) the first one, else the list's heading.
    const row = list.current?.querySelector<HTMLButtonElement>(`button[data-row="${CSS.escape(id)}"]`) ?? list.current?.querySelector<HTMLButtonElement>("button[data-row]");
    (row ?? document.getElementById(LIST_HEADING))?.focus();
  });
  if (state.failed) return <LoadError message={errorWords(state.failed.error)} error={state.failed.error} onRetry={state.failed.retry} className="m-4 max-lg:mx-0" />;
  if (rows.length === 0) {
    return <Nothing icon="inbox" title="No messages" line={state.q ? `Nothing here matches “${state.q}”.` : overview.fetching ? "Still bringing the mail in from Gmail…" : state.address ? `Nothing for ${state.address} here.` : state.show === "unread" ? "Nothing unread here." : "This mailbox is empty."} />;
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
    <div className="mail-list min-h-0 flex-1 lg:overflow-y-auto" data-waiting={state.waiting || undefined}>
      <ul key={landed} ref={list} className="flex flex-col gap-0.5 px-2 pt-1 pb-2 max-lg:-mx-2 max-lg:px-0" aria-label={`Conversations in ${boxLabel(state.view)}`} onKeyDown={move}>
        {rows.map((m) => (
          <MailRow key={m.id} message={m} view={state.view} selected={state.openId === m.id} tabbable={stop === m.id}
            onFocus={() => setFocused(m.id)} onOpen={() => state.open(m.id)}
            onStar={m.spam || m.trash ? undefined : () => star.mutate({ id: m.id, action: m.starred ? "unstar" : "star", thread: true })} />
        ))}
      </ul>
      {star.isError && <FormAlert className="px-4 py-3 max-lg:px-0">{errorWords(star.error)}</FormAlert>}
      {overview.more && (
        <p className="px-5 pt-2 pb-5 text-[13px] text-app-muted max-lg:px-0">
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
    <li className="mail-row relative" data-here={selected || undefined}>
      {/* eslint-disable-next-line no-restricted-syntax -- a message's row in the mail list, moved through with the arrow keys */}
      <button type="button" data-row={m.id} tabIndex={tabbable ? 0 : -1} aria-current={selected ? "true" : undefined} onFocus={onFocus} onClick={onOpen}
        className={cn("flex w-full items-start gap-3 rounded-[inherit] py-3 pr-3 pl-3 text-left max-lg:px-2", ring, "focus-visible:-outline-offset-2")}>
        <Avatar size="md" name={face} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-sm text-ink", m.unread ? "font-semibold" : "font-normal")}>
              {m.unread && <span className="sr-only">Unread, </span>}{toThem && <span className="text-app-muted">To: </span>}{who}
            </span>
            <time dateTime={m.at} title={when(m.at)} className="shrink-0 text-xs text-app-muted tabular-nums">{m.at ? postedAgo(m.at) : ""}</time>
          </span>
          <span className={cn("flex min-w-0 items-center gap-1.5 pr-8 text-[13px]", m.unread ? "font-semibold text-ink" : "text-app-muted")}>
            <span className="truncate">{m.subject}</span>
            {m.threadCount > 1 && <span className="shrink-0 font-normal text-app-muted">({m.threadCount})<span className="sr-only"> messages</span></span>}
            {m.attachments && <><Icon name="paperclip" className="size-3.5 text-app-muted" /><span className="sr-only">, with attachments</span></>}
          </span>
        </span>
      </button>
      {onStar && (
        <IconButton label="Star" look="plain" tabIndex={-1} aria-pressed={m.starred} onClick={onStar} title={m.starred ? "Unstar" : "Star"}
          className="mail-star absolute right-1 bottom-1 max-sm:-bottom-1">
          <Icon name="star" className="size-4" />
        </IconButton>
      )}
    </li>
  );
}
