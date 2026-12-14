// The lead form on a Business member's profile (SYE-78; the Lexicon spec §8 Extras, Tiers §2 Profile, Business): a
// member writes her a short message, sent under the name on the sender's own profile. Self-contained: the profile page
// mounts it with the member's slug; it renders nothing when the server says this reader may not send one there. Mounted,
// it also records the page's view for a Business member's profile stats (never on a hover's preload, which mounts nothing).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { InlineError } from "@/app/layout/app-ui";
import { fieldClass, primaryButton } from "@/app/layout/app-classes";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { errorMessage } from "@/features/account/helpers";
import { LEAD_MAX } from "./types";
import { leadFormQuery, recordView, useSendLead } from "./queries";

/** `heading`: the level its title takes where it is mounted (h2 standing on its own under the profile). */
export function LeadForm({ slug, heading: H = "h3" }: { slug: string; heading?: "h2" | "h3" }) {
  const state = useQuery(leadFormQuery(slug));
  const send = useSendLead(slug);
  const [message, setMessage] = React.useState("");
  const [sent, setSent] = React.useState(false);
  const id = React.useId();
  // Sending swaps the form for "Sent.", and "Write another" swaps it back: focus goes with each (MEM-1).
  const land = useFocusLanding();
  const again = React.useRef<HTMLButtonElement>(null);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const form = state.data;
  const length = [...message].length;
  React.useEffect(() => { void recordView(slug); }, [slug]);

  if (state.isError) return <InlineError message="We couldn’t load the message form." onRetry={() => void state.refetch()} />;
  if (!form) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    send.mutate(message, { onSuccess: () => { setMessage(""); setSent(true); land(() => again.current); } });
  };

  return (
    <section aria-labelledby={`${id}-h`} className="grid gap-3 rounded-air-md border border-ink/15 p-4">
      <H id={`${id}-h`} className="font-serif text-2xl">Work with {form.to}</H>
      {sent ? (
        <div className="grid gap-2">
          <p role="status">Sent. {form.to} will find your message on her account page; she gets no email address of yours.</p>
          <div><button ref={again} type="button" className={primaryButton} onClick={() => { setSent(false); send.reset(); land(() => field.current); }}>Write another</button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-2">
          <label htmlFor={`${id}-message`} className="air-lbl">Your message to {form.to}</label>
          <textarea ref={field} id={`${id}-message`} className={fieldClass} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} aria-describedby={`${id}-help`} />
          <p id={`${id}-help`} className="text-sm text-app-muted">
            Sent as {form.from}. {length} of {LEAD_MAX} characters, plain text. Neither of you sees the other’s email address.
          </p>
          {send.isError && <p role="alert" className="text-sm text-danger">{errorMessage(send.error)}</p>}
          <div>
            <button type="submit" className={primaryButton} disabled={send.isPending || !message.trim() || length > LEAD_MAX}>Send message</button>
          </div>
        </form>
      )}
    </section>
  );
}
