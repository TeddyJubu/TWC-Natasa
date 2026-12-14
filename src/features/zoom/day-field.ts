import * as React from "react";

/**
 * For a day field with a time beside it: a day she clears takes its time with it, since a time alone can't be sent.
 * Only once she leaves the field: a browser also reads a day half typed as none. A time set with no day yet is kept.
 */
export function useDayField(date: string, clear: () => void) {
  const before = React.useRef("");
  return {
    onFocus: () => { before.current = date; },
    onBlur: () => { if (before.current && !date) clear(); },
  };
}
