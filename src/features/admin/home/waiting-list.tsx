// The worktable's list: a line for each thing that waits, longest first. Look: waiting.css.
import * as React from "react";
import { cn } from "@/index";
import { Avatar, OpenRow, ShowMore } from "@/ui";
import { KINDS, waited, type WaitingItem, type WaitingKind } from "./waiting-items";

/** A kind's small colour mark; its word is always beside it. */
export const KindMark = ({ kind }: { kind: WaitingKind }) => <i aria-hidden className={cn("ahw-mark", KINDS[kind].field)} />;

/** Where the list stands alone (below lg), how many lines it shows before "Show all". */
const FIRST = 6;

/** One stop for Tab, then the arrow keys, as the mail list has it: sixty applications are never sixty stops. */
export function WaitingList({ items, open, alone, onOpen }: {
  items: WaitingItem[]; /** The open item's key, marked in the list. */ open: string | null; alone: boolean; onOpen: (key: string) => void;
}) {
  const list = React.useRef<HTMLUListElement>(null);
  const [focused, setFocused] = React.useState<string | null>(null);
  const [all, setAll] = React.useState(false);
  const short = alone && !all && items.length > FIRST + 1;
  const shown = short ? items.slice(0, FIRST) : items;
  const has = (key: string | null) => shown.some((i) => i.key === key);
  const stop = has(focused) ? focused : has(open) ? open : shown[0]?.key;
  const move = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const rows = [...(list.current?.querySelectorAll<HTMLButtonElement>("[data-row]") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (at < 0 || to === undefined) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, to))]?.focus();
  };
  // "Show all" leaves with its press, so the focus goes to the first line it brought.
  const showAll = () => {
    setAll(true);
    requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>("[data-row]")[FIRST]?.focus());
  };
  return (
    <div className="ahw-list ui-scroll">
      <ul ref={list} aria-label="Waiting on you, longest first" onKeyDown={move}>
        {shown.map((item) => (
          <li key={item.key} className={cn("ahw-row", item.key === open && KINDS[item.kind].field)} data-open={item.key === open || undefined}>
            <OpenRow
              data-row={item.key} tabIndex={item.key === stop ? 0 : -1} aria-current={item.key === open ? "true" : undefined}
              onFocus={() => setFocused(item.key)} onClick={() => onOpen(item.key)}
              media={<Avatar size="md" tone="stone" name={item.name} src={item.face} />}
              title={<span className="ahw-row__top"><span className="ahw-row__name">{item.name}</span><span className="sr-only">, </span><time dateTime={item.at}>{waited(item.at)}</time></span>}
              note={(
                <>
                  <span className="sr-only">, </span>
                  <span className="ahw-row__kind"><KindMark kind={item.kind} />{item.word}{item.duplicate && <span className="ahw-row__dup">Possible duplicate</span>}</span>
                  <span className="sr-only">, </span>
                  <span className="ahw-row__about">{item.about}</span>
                </>
              )}
            />
          </li>
        ))}
      </ul>
      {short && <ShowMore size="compact" className="ahw-more" onClick={showAll}>Show all {items.length}</ShowMore>}
    </div>
  );
}
