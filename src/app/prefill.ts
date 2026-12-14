// What a form fills in for the person signed in (her name and email), and takes back when she is gone.
import * as React from "react";

/**
 * Fills each named field that is still empty, and never replaces what she typed. Signed out, here or in another tab
 * (`values` go), or signed in as someone else, a field that still holds exactly what was filled in is emptied again;
 * one she changed is hers and stays. `keep`: a field that has an answer of its own on the way (a saved draft's).
 * Returns `untouched(name)`: whether a field still holds only what was filled in.
 */
export function usePrefill(
  form: React.RefObject<HTMLFormElement | null>,
  values: Record<string, string | null | undefined>,
  keep?: (name: string) => boolean,
): (name: string) => boolean {
  const filled = React.useRef(new Map<string, string>());
  const field = React.useCallback((name: string) => {
    const input = form.current?.elements.namedItem(name);
    return input instanceof HTMLInputElement ? input : null;
  }, [form]);
  const kept = React.useRef(keep);
  React.useEffect(() => { kept.current = keep; });
  const key = JSON.stringify(Object.entries(values));
  React.useEffect(() => {
    for (const [name, value] of JSON.parse(key) as [string, string | null][]) {
      const input = field(name);
      if (!input) continue;
      const was = filled.current.get(name);
      if (was !== undefined && was !== value) {
        filled.current.delete(name);
        if (input.value === was) input.value = "";
      }
      if (value && !input.value && !kept.current?.(name)) {
        input.value = value;
        filled.current.set(name, value);
      }
    }
  }, [field, key]);
  return React.useCallback((name: string) => {
    const was = filled.current.get(name);
    return was !== undefined && field(name)?.value === was;
  }, [field]);
}
