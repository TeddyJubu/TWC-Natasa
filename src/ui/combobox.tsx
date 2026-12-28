// One answer from a long list, found by typing (ui-sdk's Combobox) in the library's field. Look and motion: combobox.css.
import * as React from "react";
import {
  Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxItemIndicator, ComboboxLabel, ComboboxList, ComboboxTrigger,
} from "@ui-sdk/react/combobox";
import { cn } from "@/index";
import { Icon } from "./icon";

export type ComboOption = { value: string; label: string; /** A quieter line under the name: an email, a state. */ description?: React.ReactNode };

/**
 * A field whose list narrows as she types: a name among two hundred members. The label sits above as a Field's does,
 * the chevron opens the whole list, and `children` go under the box (a suggestion to take). `match` decides what
 * typing finds; by default the label, any case. `named` is the label of a value no longer among `options`.
 */
export function ComboField({ label, options, value, onValueChange, placeholder, empty = "Nothing matches.", match, named, disabled, compact, showAll = "Show all", className, children }: {
  label: React.ReactNode; options: ComboOption[]; value: string | null; onValueChange: (value: string | null) => void;
  placeholder?: string; empty?: React.ReactNode; match?: (option: ComboOption, query: string) => boolean; named?: string;
  disabled?: boolean; compact?: boolean;
  /** The chevron's name for a screen reader: "Show members". */
  showAll?: string;
  className?: string; children?: React.ReactNode;
}) {
  const byValue = React.useMemo(() => new Map(options.map((o) => [o.value, o])), [options]);
  const found = match ?? ((o: ComboOption, q: string) => o.label.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Combobox
      value={value} disabled={disabled} autoHighlight onValueChange={(next) => onValueChange(next === null ? null : String(next))}
      itemToLabel={(key) => byValue.get(String(key))?.label ?? named ?? ""}
      filter={(item, query) => { const o = byValue.get(String(item.value)); return !!o && found(o, query); }}
    >
      <div className={cn("twc-field", className)}>
        <ComboboxLabel>{label}</ComboboxLabel>
        <div className="ui-inset ui-combo">
          <ComboboxInput placeholder={placeholder} autoComplete="off" className={cn("twc-input", compact && "twc-input--sm")} />
          <ComboboxTrigger aria-label={showAll} className="ui-inset__btn"><span><Icon name="chevron-down" /></span></ComboboxTrigger>
        </div>
        {children}
      </div>
      <ComboboxContent sideOffset={4} className="ui-combo__list">
        <ComboboxEmpty className="ui-combo__empty">{empty}</ComboboxEmpty>
        <ComboboxList>
          {options.map((o) => (
            <ComboboxItem key={o.value} value={o.value} label={o.label} className="ui-menu-row ui-combo__row">
              <span className="ui-combo__words">
                {o.label}
                {o.description && <span className="ui-combo__more">{o.description}</span>}
              </span>
              <ComboboxItemIndicator className="ui-menu__check"><Icon name="check" /></ComboboxItemIndicator>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/**
 * What a text field she is writing in suggests at the caret (a member after an @): a list under the field, which keeps the
 * focus. The field's own keys move through it (`active`) and it is tied to the field by `id`: `aria-controls`, and
 * `aria-activedescendant={`${id}-${active}`}`. Put it in a box with `position: relative`, after the field.
 */
export function Suggestions({ id, label, options, active, onActive, onPick }: {
  id: string; label: string; active: number; onActive: (i: number) => void; onPick: (value: string) => void;
  options: (ComboOption & { media?: React.ReactNode })[];
}) {
  return (
    <>
      {options.length > 0 && (
        <ul id={id} role="listbox" aria-label={label} className="ui-combo__list ui-suggest">
          {options.map((o, i) => (
            // The press never takes the focus out of the field; the keys are the field's (aria-activedescendant).
            <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={i === active} data-highlighted={i === active || undefined} className="ui-menu-row ui-suggest__row"
              onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onPointerMove={() => { if (i !== active) onActive(i); }} onClick={() => onPick(o.value)}>
              {o.media}
              <span className="ui-combo__words">{o.label}{o.description && <span className="ui-combo__more">{o.description}</span>}</span>
            </li>
          ))}
        </ul>
      )}
      <span role="status" className="sr-only">{options.length > 0 && `${options.length} ${options.length === 1 ? "suggestion" : "suggestions"}. Arrow keys to choose, Enter to take one.`}</span>
    </>
  );
}
