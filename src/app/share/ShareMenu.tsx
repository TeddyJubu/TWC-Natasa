import * as React from "react";
import { cn } from "@/index";
import { ActButton, ActWords, Button, Icon, Popover, PopoverPanel, PopoverTrigger, Tick, actClass, buttonClass, menuRowClass, moveAlong } from "@/ui";
import type { Audience } from "@/features/feed/audience";
import { shareWords, canShareNatively, shareTargets, shareUrl, type ShareKind } from "./share-link";

export interface ShareMenuProps {
  /** What it is. Its words are fixed and neutral (`shareWords`): no member, no post text, nothing of an article leaves with the link. */
  kind: ShareKind;
  /** Who can see it, which the menu says in one line. Left out: a post its constellation, an article every member. */
  audience?: Audience;
  /** The path of the one thing shared, on this site: `/feed?post=<id>`, `/articles/<slug>` or a public post's `/posts/<id>`. */
  path: string;
  /** A second line, for its writer: how to let more people open it. */
  hint?: string;
  /** `act` is the quiet word in a post's row (Like, Comment, Share); `button` is the outlined pill on a page. */
  look?: "act" | "button";
  /** On a phone, its icon alone (a post's row of five). */
  tight?: boolean;
  className?: string;
}

const lookClass = (look: "act" | "button", className?: string, tight?: boolean) => (look === "act" ? actClass({ tight }, className) : buttonClass({ variant: "outline", size: "caps" }, className));

/**
 * Share for a post or an article that is published (a draft is given none): a button that opens a small menu of ways to
 * send its link on, Copy link, WhatsApp, Facebook, X, LinkedIn, Email and Text message, each a plain link the member's own
 * click opens (new tab for the web ones, `noopener noreferrer`), with no third-party script and nothing fetched. Where the
 * device has a share sheet, Share opens that and a second button, "More ways to share", opens the same menu. The link
 * asks for sign-in unless its writer made it public; the menu says which in one line.
 * @example <ShareMenu kind="post" path={`/feed?post=${post.id}`} look="act" />
 */
export function ShareMenu({ kind, audience, path, hint, look = "act", tight, className }: ShareMenuProps) {
  const [open, setOpen] = React.useState(false);
  // After the first paint, so the server's HTML and the browser's agree: a share sheet is the browser's to say.
  const [native, setNative] = React.useState(false);
  React.useEffect(() => setNative(canShareNatively()), []);
  const words = shareWords(kind, audience);
  const label = look === "act" ? "Share" : <>Share <span aria-hidden>↗</span></>;

  const sheet = async () => {
    try {
      await navigator.share({ title: words.title, text: words.message, url: shareUrl(path) });
    } catch (error) {
      // Closing the share sheet is no failure; anything else leaves the menu to try.
      if ((error as Error).name !== "AbortError") setOpen(true);
    }
  };

  const menu = (
    <Popover open={open} onOpenChange={setOpen}>
      {native ? (
        <>
          {look === "act"
            ? <ActButton icon="share-2" tight={tight} className={className} onClick={() => void sheet()}>{label}</ActButton>
            : <Button variant="outline" size="caps" className={className} onClick={() => void sheet()}>{label}</Button>}
          <PopoverTrigger aria-label="More ways to share" className={lookClass(look, "min-w-11 justify-center")}>
            <Icon name="chevron-down" className="size-4" />
          </PopoverTrigger>
        </>
      ) : (
        <PopoverTrigger className={lookClass(look, className, tight)}>{look === "act" ? <><Icon name="share-2" /><ActWords>{label}</ActWords></> : <span>{label}</span>}</PopoverTrigger>
      )}
      <PopoverPanel look="soft" align="start" className="w-[min(300px,calc(100vw-24px))]">
        <Ways kind={kind} audience={audience} path={path} hint={hint} />
      </PopoverPanel>
    </Popover>
  );
  // In a post's row the two buttons are one item, so they never part over a line.
  return look === "act" ? <span className="inline-flex">{menu}</span> : menu;
}

/** A row's mark: the web ones say they leave the site, mail and text say which app takes over. */
const ICON: Partial<Record<string, "mail" | "message-circle">> = { email: "mail", text: "message-circle" };

/** The menu's body, drawn only while it is open, so the address is read in the browser, never on the server. */
function Ways({ kind, audience, path, hint }: Pick<ShareMenuProps, "kind" | "audience" | "path" | "hint">) {
  const url = shareUrl(path);
  const [status, setStatus] = React.useState<{ text: string; done?: boolean } | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setStatus({ text: "Link copied.", done: true });
    } catch {
      setStatus({ text: `Couldn’t copy it here. The link is ${url}` });
    }
  };
  return (
    <div className="flex flex-col">
      <p className="px-4 pt-3 pb-2 text-sm text-air-muted">{shareWords(kind, audience).note}{hint && ` ${hint}`}</p>
      <ul onKeyDown={(e) => moveAlong(e, true)}>
        <li>
          {/* eslint-disable-next-line no-restricted-syntax -- a menu's row that copies: the library's row look (menuRowClass) on the one button that is not a link */}
          <button type="button" className={menuRowClass()} onClick={() => void copy()}><Icon name="copy" className="size-4" />Copy link</button>
        </li>
        {shareTargets(kind, url, audience).map((t) => (
          <li key={t.id}>
            <a href={t.href} className={menuRowClass()} {...(t.tab && { target: "_blank", rel: "noopener noreferrer" })}>
              <Icon name={ICON[t.id] ?? "external-link"} className="size-4" />{t.label}
              {t.tab && <span className="sr-only"> (opens in a new tab)</span>}
            </a>
          </li>
        ))}
      </ul>
      {/* Always there, empty or not: a screen reader reads out only what changes in a region it already knew. */}
      <p role="status" aria-live="polite" className={cn("flex items-center gap-1.5 px-4 text-sm text-air-muted", status && "py-2")}>
        {status?.done && <Tick key={status.text} />}{status?.text}
      </p>
    </div>
  );
}
