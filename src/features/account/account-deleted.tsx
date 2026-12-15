// The word that deleting her account worked (TWCN-21, MEM-4): DeleteAccount sends her home with this history entry's
// state, and the home page says so in one line. Client-safe: no server imports.
import * as React from "react";
import { Notice } from "@/ui";

declare module "@tanstack/history" {
  interface HistoryState {
    /** Set by "Delete my account for good" once the account is gone. */
    accountDeleted?: true;
  }
}

/** Whether this history entry is the landing after her account was deleted, read in the browser after hydration. */
function readAccountDeleted(): boolean {
  if (typeof window === "undefined") return false;
  const state: unknown = window.history.state;
  return !!state && typeof state === "object" && (state as { accountDeleted?: unknown }).accountDeleted === true;
}

/** "Your account is deleted.", on the page she lands on, only after the deletion. */
export function AccountDeletedNotice() {
  const [deleted, setDeleted] = React.useState(false);
  React.useEffect(() => setDeleted(readAccountDeleted()), []);
  return (
    <div role="status">
      {deleted && <div className="twc-sec twc-sec--tight"><Notice>Your account is deleted.</Notice></div>}
    </div>
  );
}
