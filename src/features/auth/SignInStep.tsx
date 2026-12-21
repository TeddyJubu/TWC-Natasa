// One step of how she signs in, on Account settings: its mark and the line on to the next, its name, what it holds and
// what she can do about it. Drawn by AccountSettings.tsx.
import type * as React from "react";
import { Icon } from "@/ui";

export function SignInStep({ n, name, title, last, children }: {
  /** Its number. */
  n: number; name: string; title: React.ReactNode; /** Nothing after it, so no line. */ last?: boolean; children?: React.ReactNode;
}) {
  return (
    <li className="me-step" data-last={last || undefined}>
      <span aria-hidden className="me-step__mark"><Icon name="check" /></span>
      <p className="me-mono">Step {n} · {name}</p>
      <h3>{title}</h3>
      {children}
    </li>
  );
}
