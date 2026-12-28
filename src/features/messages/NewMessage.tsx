// The picker for a new message: a search over the members she may write to (`MessagesSite.search`), and a press on one opens
// the conversation (or the one she already has with her).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { refusedWords } from "@/app/refusal";
import { Avatar, Dialog, DialogClose, SearchField, Spinner } from "@/ui";
import { useController } from "./use-messages.ts";

const WAIT_MS = 250;

export function NewMessage({ open, onClose, onOpened }: { open: boolean; onClose: () => void; onOpened: (id: string) => void }) {
  const c = useController();
  const [words, setWords] = React.useState("");
  const [typed, setTyped] = React.useState("");
  const [opening, setOpening] = React.useState<number | null>(null);
  const [error, setError] = React.useState("");
  // Asked a moment after she stops typing, and never for nothing.
  React.useEffect(() => { const t = setTimeout(() => setTyped(words.trim()), WAIT_MS); return () => clearTimeout(t); }, [words]);
  const found = useQuery({ queryKey: ["messages", "search", typed], queryFn: () => c.site.search(typed), staleTime: 60_000, ...(typed && open ? {} : { enabled: false }) });
  const waiting = words.trim() !== typed || found.isFetching;

  async function pick(number: number) {
    if (opening !== null) return;
    setOpening(number); setError("");
    try {
      onOpened(await c.open(number));
      onClose();
    } catch (e) {
      setError(refusedWords(e, "We couldn’t open that conversation. Please try again."));
    } finally { setOpening(null); }
  }

  return (
    <Dialog
      open={open} onClose={() => { setWords(""); setTyped(""); setError(""); onClose(); }} size="md" title="New message" busy={opening !== null} error={error}
      description="Find a member by her name. Only the two of you will see what you write."
      footer={<DialogClose>Cancel</DialogClose>}
    >
      <SearchField value={words} onValue={setWords} busy={waiting && !!words.trim()} aria-label="Member’s name" placeholder="Start typing a name" />
      <p role="status" className="sr-only">{typed && !waiting && found.data?.length ? `${found.data.length} ${found.data.length === 1 ? "member" : "members"} found` : ""}</p>
      <div className="msg-picks">
        {!typed ? <p className="msg-none">Type a name to find a member.</p>
          : found.isError ? <p role="status" className="msg-none">We couldn’t search just now. Try again in a moment.</p>
          : found.data && found.data.length === 0 && !waiting ? <p role="status" className="msg-none">No member called “{typed}”. Members who aren’t listed in the directory don’t show here.</p>
          : found.data && (
            <ul className="msg-pick-list">
              {found.data.map((p) => (
                <li key={p.number}>
                  {/* eslint-disable-next-line no-restricted-syntax -- a member's row in the picker, as the conversation list's row is */}
                  <button type="button" className="msg-pick" onClick={() => void pick(p.number)} aria-disabled={opening !== null || undefined}>
                    <Avatar name={p.name} src={p.image} size="lg" />
                    <span className="msg-row-main"><span className="msg-row-name">{p.name}</span>{p.area && <span className="msg-row-area">{p.area}</span>}</span>
                    {opening === p.number && <Spinner className="size-4" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
      </div>
    </Dialog>
  );
}
