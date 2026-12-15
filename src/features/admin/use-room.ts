import * as React from "react";
import { useNarrow } from "@/app/layout/narrow";

/**
 * Whether the element given the ref is narrower than `min` pixels: a table that needs `min` to show its columns is drawn
 * as stacked rows below it. The viewport rule (`useNarrow`) only guesses at a card's width, and guesses wide where the
 * page keeps a reading width and room for Eve (a 1280px window leaves the members card about 870px), so the table
 * scrolled sideways with her actions out of sight. Until the card has been measured (the server's HTML, a test's window
 * with no layout) the viewport rule answers, so the first paint matches it.
 */
export function useNarrowerThan<T extends HTMLElement>(min: number): [React.RefCallback<T>, boolean] {
  const viewport = useNarrow();
  const [measured, setMeasured] = React.useState<boolean | null>(null);
  const observer = React.useRef<ResizeObserver | null>(null);
  const ref = React.useCallback((node: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node || typeof ResizeObserver === "undefined") return;
    // No width is no layout (a hidden tab, a test's window): that says nothing, so the last answer stands.
    const check = () => { const { width } = node.getBoundingClientRect(); if (width > 0) setMeasured(width < min); };
    observer.current = new ResizeObserver(check);
    observer.current.observe(node);
    check();
  }, [min]);
  return [ref, measured ?? viewport];
}
