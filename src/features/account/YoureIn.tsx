import * as React from "react";
import { Button, ButtonAnchor, ButtonLink, Icon, TextAnchor } from "@/ui";

const storageKey = (userId: string) => `twc-youre-in:v1:${userId}`;

/**
 * The welcome (Tiers spec §7 step 8) after approval, at the top of /account while her card is still private: what to do
 * first, and the two ways on. The star under it asks the questions, and the week under that has her next events. Dismiss
 * is per account in localStorage so a shared browser doesn't hide it for someone else.
 */
export function YoureIn({ userId }: { userId: string }) {
  const key = storageKey(userId);
  const headingId = React.useId();
  const [open, setOpen] = React.useState(() => {
    try {
      return localStorage.getItem(key) !== "1";
    } catch {
      return true;
    }
  });
  if (!open) return null;

  function dismiss() {
    try {
      localStorage.setItem(key, "1");
    } catch {
      /* private mode: still hide for this visit */
    }
    setOpen(false);
    document.getElementById("main")?.focus({ preventScroll: true });
  }

  return (
    <section id="youre-in" aria-labelledby={headingId} className="me-welcome twc-c-lime">
      <header>
        <div>
          <h2 id={headingId}>You’re in</h2>
          <p>Welcome to The Women’s Collective. Your card is a private draft until you choose to show it.</p>
        </div>
        <Button variant="outline" size="compact" className="shrink-0" onClick={dismiss}>Got it</Button>
      </header>
      <ol>
        <li><span aria-hidden className="me-mono">01</span><p>Check the draft we filled from your application: role, business, and anything else you already answered.</p></li>
        <li><span aria-hidden className="me-mono">02</span><p>Add a portrait, the round one below, and light a point or two of your <TextAnchor href="#profile-star">profile star</TextAnchor>.</p></li>
        <li><span aria-hidden className="me-mono">03</span><p>When you’re ready to appear, turn on the member directory under your name, so other members can find you.</p></li>
      </ol>
      <div className="me-welcome__acts">
        <ButtonAnchor href="#visibility" size="compact">Open visibility <Icon name="eye" /></ButtonAnchor>
        <ButtonLink variant="outline" size="compact" to="/directory">Browse the directory <Icon name="arrow-right" /></ButtonLink>
      </div>
    </section>
  );
}
