// /admin: only what needs a decision, a card each; the rest is one line.
import { Link } from "@tanstack/react-router";
import { sectionItem, type AdminSection } from "@/app/layout/shell-nav";
import { cn } from "@/index";
import { Chip, Icon, Stat } from "@/ui";
import { useWaiting } from "./waiting";
import { SectionHead, Ticket } from "./kit";
import { liftCard, meta } from "./kit-shared";

type QueryState = { isError: boolean; isPending: boolean };
/** One thing on Home: its figure, a chip when something waits on you, and a line of context. */
export type TileData = { figure: number | null; unit: string; waiting?: string | null; note?: string | null; query: QueryState };

/**
 * Each Home card is a canvas colour field (`twc-c-*`), ink text on every one: the field re-points muted text and links
 * at ink (twc-app.css), since muted misses AA on some of them. `bg-transparent` lets the field show through the box.
 */
const TILE_FIELD: Partial<Record<AdminSection, string>> = { inbox: "twc-c-lilac", applications: "twc-c-blush", reviews: "twc-c-lime", bookings: "twc-c-band-butter", zoom: "twc-c-sky" };

/** The whole tile is its section's link (the heading's link stretches over it), like the form cards. */
export function OverviewTile({ section, tile }: { section: AdminSection; tile: TileData }) {
  const item = sectionItem(section);
  const headingId = `overview-${section}`;
  const linkCls = "outline-none after:absolute after:inset-0 after:content-['']";
  const note = tile.query.isError ? "Couldn’t load this. Open it to try again." : tile.note;
  return (
    <article aria-labelledby={headingId} className={cn(liftCard, TILE_FIELD[section] ?? "twc-c-lilac")}>
      <Ticket className="h-full bg-transparent"
        stub={(
          <div className="flex items-center justify-between gap-3 text-[13px] text-app-muted">
            <span className="min-w-0">{note || "Open"}</span>
            <Icon name="arrow-right" className="size-4 shrink-0 text-ink transition-transform duration-(--ui-dur-fast) group-hover:translate-x-0.5 motion-reduce:transition-none" />
          </div>
        )}>
        <div className="flex items-start justify-between gap-3">
          <h3 id={headingId} className="flex min-w-0 items-center gap-2 font-display text-[22px]/[1.2] text-ink">
            <Icon name={item.icon} className="size-4.5 shrink-0 text-app-muted" />
            <Link to="/admin/$section" params={{ section }} className={linkCls}>{item.label}</Link>
          </h3>
          {tile.waiting && <Chip tone="pending">{tile.waiting}</Chip>}
        </div>
        <Stat value={tile.figure} label={tile.unit} />
      </Ticket>
    </article>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const listOf = (items: string[], word: string) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}` : items[0] ?? "");

/** /admin: only what needs a decision, a card each; the rest is one line. A list that failed to load gets a card too. */
export function AdminOverview() {
  const { inbox, applications: apps, reviews, bookings, zoom, counts: n } = useWaiting();
  const duplicates = apps.data?.filter((a) => a.duplicate).length ?? 0;
  const waiting: [AdminSection, TileData][] = [
    ["inbox", { figure: n.inbox ?? null, unit: "new", waiting: "to answer", note: "Messages, partnership inquiries and event requests", query: inbox }],
    ["applications", { figure: n.applications ?? null, unit: "pending", waiting: "to review",
      note: apps.data && `${apps.data.length} in all${duplicates ? ` · ${plural(duplicates, "possible duplicate")}` : ""}`, query: apps }],
    ["reviews", { figure: n.reviews ?? null, unit: "to read", waiting: "to apply", note: "Members’ answers to their review links", query: reviews }],
    ["bookings", { figure: n.bookings ?? null, unit: "requested", waiting: "to confirm",
      note: bookings.data && `${bookings.data.filter((b) => b.status === "confirmed").length} confirmed`, query: bookings }],
    ["zoom", { figure: n.zoom ?? null, unit: "requested", waiting: "to confirm", note: "Members asking to host a Zoom", query: zoom }],
  ];
  const shown = waiting.filter(([, t]) => t.figure || t.query.isError);
  const clear = waiting.filter(([, t]) => t.figure === 0).map(([s]) => sectionItem(s).label);

  const counts = ([[n.inbox, "message"], [n.applications, "application"], [n.reviews, "member review"], [n.bookings, "headshot request"], [n.zoom, "Zoom host request"]] as const)
    .filter(([c]) => c);
  const loaded = waiting.every(([, t]) => !t.query.isPending);
  const failed = waiting.some(([, t]) => t.query.isError);
  const list = listOf(counts.map(([c, what]) => plural(c!, what)), "and");
  // "1 message is waiting", but "2 messages are" and "1 message and 1 application are".
  const verb = counts.length === 1 && counts[0]![0] === 1 ? "is" : "are";
  const summary = !loaded ? "Checking what’s waiting…"
    : counts.length ? `${list} ${verb} waiting on you.`
    : failed ? "Some of this couldn’t load, so there may be more waiting."
    : "Nothing is waiting on you.";

  return (
    <section id="home-waiting" aria-labelledby="overview-waiting" className="flex flex-col gap-4">
      <SectionHead id="overview-waiting" title="Waiting on you"><span role="status">{summary}</span></SectionHead>
      {/* Two by two when they pair up, so one card is never left alone on a row. */}
      <div className={cn("grid grid-cols-1 gap-4", shown.length % 2 === 0 && "sm:grid-cols-2")}>
        {shown.map(([section, tile]) => <OverviewTile key={section} section={section} tile={tile} />)}
      </div>
      {shown.length > 0 && clear.length > 0 && <p className={meta}>Nothing new in {listOf(clear, "or")}.</p>}
    </section>
  );
}
