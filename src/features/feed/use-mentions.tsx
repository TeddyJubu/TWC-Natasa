// Naming a member with @ in the composer, a reply or an edit: once she has typed an @, the members who will read it are
// read, and those whose name starts with what follows are listed under the field. What is sent is their numbers; the
// server keeps the ones it finds in the words and may tell (feed.server.ts, saveMentions).
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Avatar, Suggestions } from "@/ui";
import { MAX_MENTIONS } from "./kinds";
import type { Audience } from "./audience";
import { mentionableQuery, type FeedMember } from "./queries";
import { mentionAt, mentionPattern } from "./text";

/** Members listed at once. */
const SHOWN = 6;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The whole name, or any word of it, starts with what she typed; whole names first. */
const matches = (people: FeedMember[], query: string) => {
  const q = plain(query);
  const whole = people.filter((p) => plain(p.name).startsWith(q));
  return [...whole, ...people.filter((p) => !whole.includes(p) && plain(p.name).split(/[\s-]+/).some((w) => w.startsWith(q)))].slice(0, SHOWN);
};

type Field = HTMLTextAreaElement;
/** `postId`: the post she replies under or edits; else `audience`, whom a new post of hers is for. */
export function useMentions({ value, onValue, postId, audience, field }: { value: string; onValue: (value: string) => void; postId?: string; audience?: Audience; field: React.RefObject<Field | null> }) {
  const id = React.useId();
  const [caret, setCaret] = React.useState<number | null>(null);
  const [chosen, setChosen] = React.useState({ query: "", at: 0 });
  const [shut, setShut] = React.useState<number | null>(null); // the @ whose list she closed
  const people = useQuery({ ...mentionableQuery(postId, audience), ...(value.includes("@") ? {} : { enabled: false }) }).data ?? [];
  const picked = React.useRef(new Map<string, number>()); // whom she picked, where two members share a name
  const here = caret === null ? null : mentionAt(value, caret);
  const found = here && here.from !== shut ? matches(people, here.query) : [];
  const active = here && chosen.query === here.query ? Math.min(chosen.at, found.length - 1) : 0;
  const choose = (at: number) => here && setChosen({ query: here.query, at });

  function pick(member: FeedMember | undefined) {
    if (!member || !here || caret === null) return;
    const before = `${value.slice(0, here.from)}@${member.name} `;
    picked.current.set(member.name, member.number);
    onValue(before + value.slice(caret).replace(/^ /, ""));
    setCaret(before.length);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(before.length, before.length); });
  }
  const read = (e: React.SyntheticEvent<Field>) => setCaret(e.currentTarget.selectionStart === e.currentTarget.selectionEnd ? e.currentTarget.selectionStart : null);
  return {
    /** For the field. Its own `onKeyDown` runs after, unless the list took the key (`defaultPrevented`). */
    props: {
      onSelect: read, onInput: read, onBlur: () => setCaret(null),
      onKeyDown: (e: React.KeyboardEvent<Field>) => {
        if (!found.length || e.nativeEvent.isComposing) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") choose((active + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
        else if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || e.key === "Tab") pick(found[active]);
        else if (e.key === "Escape") { setShut(here!.from); e.stopPropagation(); }
        else return;
        e.preventDefault();
      },
      "aria-autocomplete": "list" as const,
      ...(found.length ? { "aria-controls": id, "aria-activedescendant": `${id}-${active}` } : {}),
    },
    list: (
      <Suggestions id={id} label="Members to mention" active={active} onActive={choose} onPick={(n) => pick(found.find((p) => String(p.number) === n))}
        options={found.map((p) => ({ value: String(p.number), label: p.name, description: p.line || p.area, media: <Avatar name={p.name} src={p.image} size="sm" /> }))} />
    ),
    /** The numbers of the members these words name. */
    numbers: (text: string) => [...new Map(people.filter((p) => mentionPattern([p.name])!.test(text)).map((p) => [p.name, picked.current.get(p.name) ?? p.number])).values()].slice(0, MAX_MENTIONS),
  };
}
