// One step of how she signs in, on Account settings: its mark and the line on to the next, its name, how it stands, and
// what she can do about it. Drawn by AccountSettings.tsx and SecondFactor.tsx.
import type * as React from "react";
import { Icon } from "@/ui";

export type StepState = "set" | "open" | "locked";

export function SignInStep({ n, name, title, state, last, children }: {
  /** Its number; none for what the steps open. */
  n?: number; name: string; title: React.ReactNode; state: StepState; /** Nothing after it, so no line. */ last?: boolean; children?: React.ReactNode;
}) {
  return (
    <li className="me-step" data-state={state} data-last={last || undefined}>
      <span aria-hidden className="me-step__mark">{state === "set" ? <Icon name="check" /> : state === "locked" ? <Icon name="lock" /> : n}</span>
      <p className="me-mono">{n ? `Step ${n}` : "Then"} · {name}</p>
      <h3>{title}</h3>
      {children}
    </li>
  );
}
