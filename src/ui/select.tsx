// One answer of a list, or several. The design system's SelectControl (ui-sdk) in the library's field: select.css.
import type * as React from "react";
import { cn, MultiSelectControl, SelectControl } from "@/index";

/**
 * Takes native `<option>` and `<optgroup>` children; `""` stays a real answer and shows as the placeholder. Name it with a
 * Field's label (`htmlFor`), never by wrapping it in a `<label>`, whose click would reopen the list.
 */
export function Select({ compact, soft, className, ...rest }: { compact?: boolean; soft?: boolean } & React.ComponentProps<typeof SelectControl>) {
  return <SelectControl {...rest} className={cn("twc-input", compact && "twc-input--sm", soft && "twc-input--soft", className)} />;
}

export function MultiSelect({ compact, className, ...rest }: { compact?: boolean } & React.ComponentProps<typeof MultiSelectControl>) {
  return <MultiSelectControl {...rest} className={cn("twc-input", compact && "twc-input--sm", className)} />;
}
