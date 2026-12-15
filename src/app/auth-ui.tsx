// Shared frame for the account-access pages (/auth, /reset-password, /verified): the bare chrome around one stone
// section holding the canvas's sign-in column (`.login`: 460px, eyebrow, heading, pill fields), plus its class
// vocabulary. Styles in twc-forms.css. App-only.
import * as React from "react";
import { AppFooter, AppNav, AppPage } from "@/app/layout/AppLayout";

/** The sign-in column: no card, the fields sit straight on the stone. */
export const authCard = "twc-flogin flex min-w-0 flex-col gap-[18px]";
export const authH = "twc-h2";
export const authEyebrow = "twc-eyebrow";

/** AppPage → AppNav → main#main (one stone section) → AppFooter. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <AppPage>
      <AppNav bare />
      <main id="main" tabIndex={-1} className="outline-none">
        <section className="twc-fauth bg-sb-cream">{children}</section>
      </main>
      <AppFooter bare />
    </AppPage>
  );
}
