import * as React from "react";
import { ActButton } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Press it: it turns on and pops, the count goes up; press again to take it back. */
function LikeDemo() {
  const [on, setOn] = React.useState(false);
  const count = 4 + (on ? 1 : 0);
  return <ActButton icon="heart" pressed={on} count={count} burst aria-label={`Like, ${count}`} onClick={() => setOn(!on)}>Like</ActButton>;
}

/** Each press adds a comment, so the count rolls. */
function CommentDemo() {
  const [n, setN] = React.useState(0);
  return <ActButton count={n || undefined} aria-label={n ? `Comment, ${n}` : "Comment"} onClick={() => setN(n + 1)}>Comment</ActButton>;
}

const entry: Entry = {
  id: "act-button", name: "ActButton", group: "Actions", source: "src/ui/act.tsx",
  use: "A quiet action under a post: Like (on or off, with its count), Comment and Share. Its count rolls as it changes; turning a like on pops it once.",
  render: () => (
    <>
      <Stage title="States" on="app">
        <State name="Like, off"><ActButton icon="heart" pressed={false} count={3} aria-label="Like, 3">Like</ActButton></State>
        <State name="Like, on"><ActButton icon="heart" pressed count={4} aria-label="Like, 4">Like</ActButton></State>
        <State name="busy (on its way)"><ActButton icon="heart" pressed count={4} busy aria-label="Like, 4">Like</ActButton></State>
        <State name="disabled"><ActButton icon="heart" pressed={false} count={0} disabled aria-label="Like, 0">Like</ActButton></State>
        <State name="Comment"><ActButton icon="message-circle" aria-label="Comment">Comment</ActButton></State>
        <State name="Comment, 2"><ActButton icon="message-circle" count={2} aria-label="Comment, 2">Comment</ActButton></State>
        <State name="Share"><ActButton icon="share-2">Share</ActButton></State>
      </Stage>
      <Stage title="tight: five on one line (on a phone the words go and the icons share its width). small: under a reply" on="app">
        <State name="tight" className="w-full max-w-[560px] items-stretch"><div className="flex w-full justify-between">
          <ActButton tight icon="heart" pressed count={4} aria-label="Like, 4">Like</ActButton>
          <ActButton tight icon="message-circle" aria-label="Comment">Comment</ActButton>
          <ActButton tight icon="repeat-2" count={2} aria-label="Repost, 2">Repost</ActButton>
          <ActButton tight icon="bookmark" pressed={false}>Save</ActButton>
        </div></State>
        <State name="small"><ActButton small icon="heart" pressed={false} aria-label="Like the reply">Like</ActButton></State>
      </Stage>
      <Stage title="Press them" on="app">
        <State name="Like: pops, counts up"><LikeDemo /></State>
        <State name="Comment: the count rolls"><CommentDemo /></State>
      </Stage>
    </>
  ),
};
export default entry;
