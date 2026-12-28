// PLACEHOLDER: the page itself is built in another part of this work (docs/agents/messages.md) and replaces this file
// with the same export. It holds only what the route needs to draw.
import type { MessagesSite } from "./site";

export function MessagesPage({ site: _site, open: _open, to: _to, onOpen: _onOpen }: { site: MessagesSite; /** A conversation's id. */ open?: string; /** A member's catalogue number to begin with. */ to?: number; onOpen: (id: string | null) => void }) {
  return <p>Messages</p>;
}
