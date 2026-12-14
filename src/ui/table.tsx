// Table and FactsTable. Look: table.css.
import * as React from "react";
import { cn } from "@/index";

export type Column = string | { head: string; /** Figures, set to the right: give its cells `data-num` too. */ num?: boolean; /** Named to a screen reader only (a row's actions). */ hidden?: boolean };

/**
 * A list as a table, on hairlines. `children` is its `<tbody>` (or several): plain rows of one `<th scope="row">` and
 * `<td>`s, `data-num` on a figure. Narrower than `minWidth` it scrolls sideways, fading at the edge there is more behind,
 * and is a tab stop so the arrow keys scroll it. `label` names it.
 */
export function Table({ label, caption = label, columns, minWidth, dense, className, children }: {
  label: string; caption?: string; columns: readonly Column[]; minWidth?: string; /** Small figures in a narrow place. */ dense?: boolean; className?: string; children: React.ReactNode;
}) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={cn("ui-tablewrap", className)}>
      <table className={cn("ui-table", dense && "ui-table--dense")} style={minWidth ? { minWidth } : undefined}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => {
              const { head, num, hidden } = typeof column === "string" ? { head: column } as Exclude<Column, string> : column;
              return <th key={head} scope="col" data-num={num || undefined}>{hidden ? <span className="sr-only">{head}</span> : head}</th>;
            })}
          </tr>
        </thead>
        {children}
      </table>
    </div>
  );
}

/**
 * What each thing includes, side by side in words: a row for each, a column for each choice. On a phone a row stacks, one
 * line for each choice under its name. The explicit roles keep it a table for screen readers there, since `display` other
 * than a table's drops them in some browsers.
 */
export function FactsTable({ labelledBy, head, rows }: { labelledBy: string; head: string[]; rows: string[][] }) {
  return (
    <table role="table" aria-labelledby={labelledBy} className="twc-ptable">
      <thead role="rowgroup"><tr role="row">{head.map((h) => <th key={h} role="columnheader" scope="col">{h}</th>)}</tr></thead>
      <tbody role="rowgroup">{rows.map(([first, ...rest]) => (
        <tr key={first} role="row"><th role="rowheader" scope="row">{first}</th>{rest.map((c, i) => <td key={head[i + 1]} role="cell" data-col={head[i + 1]}>{c}</td>)}</tr>
      ))}</tbody>
    </table>
  );
}
