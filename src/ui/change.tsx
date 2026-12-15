import * as React from "react";

const textOf = (node: React.ReactNode): string => React.Children.toArray(node).map((n) => (typeof n === "string" || typeof n === "number" ? n : "·")).join("");

/**
 * Words or a number that change while she looks: the new ones fade in (`roll`: a number comes up as it grows, down as it
 * falls). Nothing moves on the first draw, and nothing is announced: a change worth saying goes in a live region.
 */
export function Changing({ children, value = textOf(children), roll }: { children: React.ReactNode; value?: string | number; roll?: boolean }) {
  const [at, setAt] = React.useState({ value, turn: 0, up: true });
  if (at.value !== value) setAt({ value, turn: at.turn + 1, up: Number(value) > Number(at.value) });
  if (at.turn === 0) return <>{children}</>;
  return <span key={at.turn} className="ui-changing" data-roll={roll ? (at.up ? "up" : "down") : undefined}>{children}</span>;
}
