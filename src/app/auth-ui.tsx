// Shared frame for the account-access pages (/auth, /reset-password, /confirm-email, /verified): the bare chrome around
// one stone section holding the Claude export's sign-in column (`.login`: 460px, every piece 16px apart), then the Star
// dictionary, which closes every page of that design, plus the column's class vocabulary. Styles in twc-forms.css. App-only.
import * as React from "react";
import { StarDictionary } from "@/app/canvas/StarDictionary";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";

/** The sign-in column: no card, the fields sit straight on the stone. */
export const authCard = "twc-flogin flex min-w-0 flex-col gap-4";
export const authForm = "twc-form flex flex-col gap-4";
export const authH = "twc-h2";
export const authEyebrow = "twc-eyebrow text-sb-ink!";

/** AppPage → AppNav → main#main (one stone section, the Star dictionary) → AppFooter. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <AppPage>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-fauth bg-sb-cream">{children}</section>
        <StarDictionary />
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
