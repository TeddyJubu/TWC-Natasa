import * as React from "react";

/**
 * A time in the event's own zone. The server has no visitor locale, so it renders `en-US` and the browser re-renders
 * in the visitor's after hydration, without a mismatch.
 */
export function useVisitorLocale(): string {
  const [locale, setLocale] = React.useState("en-US");
  React.useEffect(() => {
    if (navigator.language) setLocale(navigator.language);
  }, []);
  return locale;
}
