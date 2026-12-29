// /messages: her conversations on one side and the open one beside it (one at a time, with Back, on a phone). It is drawn from
// `@/ui` and given a `MessagesSite`, and imports nothing of the site's server, so the service's own demo draws this very page
// (docs/agents/messages.md). The route gives it the page's heading; `open` is a conversation's id and `to` a member's
// catalogue number to write to; `onOpen` says which conversation she chose (null: none, her list).
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { refusedWords } from "@/app/refusal";
import { Button, Empty, Notice } from "@/ui";
import { ConversationList } from "./ConversationList.tsx";
import { controllerFor } from "./messages-controller.ts";
import { NewMessage } from "./NewMessage.tsx";
import { ThreadView } from "./ThreadView.tsx";
import type { MessagesSite } from "./site.ts";
import { ControllerContext, useConversations, useController, useMedia, useStore } from "./use-messages.ts";
import "./messages.css";

export type MessagesPageProps = { site: MessagesSite; open?: string; to?: number; onOpen: (id: string | null) => void };

export function MessagesPage({ site, open, to, onOpen }: MessagesPageProps) {
  const qc = useQueryClient();
  // The session's one, kept between visits to the page; the page may be given a new `site` object on every render, and it asks the latest.
  const [controller] = React.useState(() => controllerFor(qc, { site }));
  React.useEffect(() => { controller.site = site; }, [controller, site]);
  React.useEffect(() => { controller.start(); return () => controller.stop(); }, [controller]);
  return (
    <ControllerContext.Provider value={controller}>
      <Panes open={open} to={to} onOpen={onOpen} />
    </ControllerContext.Provider>
  );
}

function Panes({ open, to, onOpen }: { open?: string; to?: number; onOpen: (id: string | null) => void }) {
  const c = useController();
  const list = useConversations();
  const people = useStore(c.people);
  const reconnecting = useStore(c.reconnecting);
  const touch = useMedia("(hover: none) and (pointer: coarse)");
  const [picking, setPicking] = React.useState(false);
  const [focus, setFocus] = React.useState<"composer" | "heading" | undefined>();
  const [opening, setOpening] = React.useState<null | { error: string }>(null);
  const begun = React.useRef<number | undefined>(undefined);
  const stage = React.useRef<HTMLDivElement>(null);

  // `to`: she came to write to a member (her profile's Message button): the conversation is opened, or found, and shown.
  // Kept in refs so a route that hands in a new `onOpen` every render doesn't ask again.
  const alive = React.useRef(true);
  const onOpenNow = React.useRef(onOpen), touchNow = React.useRef(touch);
  onOpenNow.current = onOpen; touchNow.current = touch;
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  React.useEffect(() => {
    if (to === undefined) { begun.current = undefined; return; }
    if (begun.current === to) return;
    begun.current = to;
    setOpening({ error: "" });
    c.open(to).then(
      (id) => { if (alive.current) { setOpening(null); setFocus(touchNow.current ? "heading" : "composer"); onOpenNow.current(id); } },
      (e: unknown) => { if (alive.current) setOpening({ error: refusedWords(e, "We couldn’t open that conversation. Please try again.") }); },
    );
  }, [to, c]);

  // A phone's keyboard covers the page without resizing it: the panes follow what is actually in view (`--msg-vh`), so the box stays visible. Times the scale, since zooming in is not a keyboard.
  React.useEffect(() => {
    const vv = window.visualViewport, el = stage.current;
    if (!vv || !el) return;
    const fit = () => el.style.setProperty("--msg-vh", `${Math.round(vv.height * vv.scale)}px`);
    fit();
    vv.addEventListener("resize", fit);
    return () => { vv.removeEventListener("resize", fit); el.style.removeProperty("--msg-vh"); };
  }, []);

  // On a phone the open conversation fills the screen under the site's header, so its box is in reach.
  React.useEffect(() => {
    if (!open || window.matchMedia?.("(min-width: 900px)").matches !== false) return;
    const quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    stage.current?.scrollIntoView?.({ block: "start", behavior: quiet ? "auto" : "smooth" });
  }, [open]);

  const conv = open ? list.data?.find((x) => x.id === open) : undefined;
  const pick = (id: string) => { setFocus(touch ? "heading" : "composer"); onOpen(id); };
  // Back: to the row she came from, so the keyboard picks up where it was, once the list is drawn again (the address may change a moment later).
  const from = React.useRef<string | undefined>(undefined);
  const back = () => { from.current = open; setFocus(undefined); onOpen(null); };
  React.useEffect(() => {
    if (open || !from.current) return;
    stage.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(from.current)}"]`)?.focus();
    from.current = undefined;
  }, [open]);

  return (
    <div ref={stage} className="msg" data-open={open || undefined}>
      <p role="status" className="msg-conn" data-on={reconnecting || undefined}>{reconnecting ? "Reconnecting…" : ""}</p>
      {opening && (
        <div className="msg-opening">
          {opening.error
            ? <Notice tone="danger" action={<Button size="compact" variant="outline" onClick={() => { begun.current = undefined; setOpening(null); onOpen(null); }}>Back to your conversations</Button>}><p>{opening.error}</p></Notice>
            : <p role="status" className="msg-none">Opening your conversation…</p>}
        </div>
      )}
      <aside className="msg-side" aria-label="Your conversations">
        <ConversationList open={open} onPick={pick} onNew={() => setPicking(true)} />
      </aside>
      <div className="msg-main">
        {!open ? (
          <Empty icon="message-circle" title="Choose a conversation" className="msg-empty">
            Pick someone from your list, or start a new message. Only the two of you will see what you write.
          </Empty>
        ) : list.data === undefined ? null : !conv ? (
          <Empty icon="message-circle" title="That conversation isn’t here" action={<Button size="compact" variant="outline" onClick={back}>Back to your conversations</Button>} className="msg-empty">
            It may have been removed. Your other conversations are still here.
          </Empty>
        ) : (
          <ThreadView key={conv.id} conversation={conv} person={people[conv.with]} focus={focus} onBack={back} />
        )}
      </div>
      <NewMessage open={picking} onClose={() => setPicking(false)} onOpened={(id) => { setFocus(touch ? "heading" : "composer"); onOpen(id); }} />
    </div>
  );
}
