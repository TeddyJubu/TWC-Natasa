// On or off, at once: no Save. Look and motion: toggle.css.
import * as React from "react";
import { Switch as SwitchRoot, SwitchThumb } from "@ui-sdk/react/switch";
import { cn } from "@/index";
import { Spinner } from "./button";

export type SwitchProps = Omit<React.ComponentProps<typeof SwitchRoot>, "children" | "className"> & {
  /** 38px wide instead of 44, for a list's row. */
  compact?: boolean;
  /** Its change is being saved: the thumb turns, it keeps the focus, and a press does nothing. */
  busy?: boolean;
  className?: string;
};
/** The switch alone, for a row that brings its own words: name it with `aria-label` or `aria-labelledby`. */
export function Switch({ compact, busy, readOnly, className, ...control }: SwitchProps) {
  return (
    <SwitchRoot {...control} readOnly={busy || readOnly} aria-busy={busy || undefined} className={cn("ui-switch", compact && "ui-switch--sm", className)}>
      <SwitchThumb className="ui-switch__thumb">{busy && <Spinner />}</SwitchThumb>
    </SwitchRoot>
  );
}

/**
 * A switch with its words, named by the whole label. With `compact` they sit on one line, the switch first; otherwise it
 * is a settings row, the switch at its end.
 */
export function Toggle({ label, description, compact, className, ...control }: SwitchProps & { label: React.ReactNode; description?: React.ReactNode }) {
  if (compact) return <label className={cn("ui-toggle ui-toggle--sm", className)}><Switch {...control} compact />{label}</label>;
  return (
    <label className={cn("ui-toggle ui-toggle--row", className)}>
      <span className="ui-toggle__words">
        <span className="ui-toggle__label">{label}</span>
        {description && <span className="ui-toggle__more">{description}</span>}
      </span>
      <Switch {...control} />
    </label>
  );
}
