// The "…" on a post: what she can do with it besides answering it. Her own she edits (for an hour), shows to more
// or fewer people (at any time) and deletes; another
// member's she follows, reads more of, mutes or reports. An admin also deletes, and keeps a reported one.
import * as React from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "@/features/account/helpers";
import { followsQuery } from "@/features/follows/queries";
import { viewerQuery } from "@/features/members/queries";
import { Icon, Menu, MenuItem, MenuPanel, MenuTrigger } from "@/ui";
import { conName } from "@/features/directory/constellations";
import { useDesk } from "./desk-context";
import { firstName } from "./format";
import { useClearReports, useFollow, useMute } from "./mutations";
import type { FeedPost } from "./queries";

export function PostMenu({ post, onEdit, onDelete }: { post: FeedPost; onEdit: () => void; onDelete: () => void }) {
  const desk = useDesk();
  const viewer = useQuery(viewerQuery).data;
  // Following stays within her own constellation (follows.server.ts), while a post for every member comes from any of them.
  const canFollow = !!viewer && viewer.member && !viewer.locked?.follow && !!viewer.constellation && conName(viewer.constellation) === post.author.area;
  const follows = useQuery({ ...followsQuery, ...(canFollow ? {} : { enabled: false }) }).data;
  const follow = useFollow();
  const mute = useMute();
  const clear = useClearReports(post.id);
  const [, redraw] = React.useReducer((n: number) => n + 1, 0); // the hour can end while the page is open: asked again as the menu opens
  const { number, name } = post.author;
  const first = firstName(name);
  const other = !post.mine && number !== undefined;
  const following = number !== undefined && !!follows?.includes(number);
  const failed = (error: Error) => desk.say(errorMessage(error));
  const canEdit = !!post.editUntil && Date.parse(post.editUntil) > Date.now();
  const canReport = !post.mine && !!desk.report;
  // An article's post goes where the article does, and a Looking for with its tab: each is chosen there.
  const canShow = post.mine && !post.article && !post.lookingFor && !!desk.audience;
  if (!canEdit && !canShow && !post.canDelete && !other && !canReport) return null;

  return (
    <Menu onOpenChange={(open) => { if (open) redraw(); }}>
      <MenuTrigger className="air-icon-btn air-icon-btn--sm air-entry-menu" title="More" aria-label={`More for ${name}’s post`}><Icon name="ellipsis" className="size-5" /></MenuTrigger>
      <MenuPanel>
        {canEdit && <MenuItem icon="pencil" onSelect={onEdit}>Edit post</MenuItem>}
        {canShow && <MenuItem icon="eye" onSelect={() => desk.audience!(post)}>Who can see this</MenuItem>}
        {other && canFollow && Array.isArray(follows) && (
          <MenuItem icon="user-plus" onSelect={() => follow.mutate({ member: number, on: !following }, { onSuccess: () => desk.say(following ? `You no longer follow ${first}` : `You follow ${first}`, true), onError: failed })}>
            {following ? `Stop following ${first}` : `Follow ${first}`}
          </MenuItem>
        )}
        {number !== undefined && <MenuItem icon="newspaper" render={<Link to="/feed" search={{ by: number }} />}>{post.mine ? "See all your posts" : `See ${first}’s posts`}</MenuItem>}
        {other && (
          <MenuItem icon="volume-x" onSelect={() => mute.mutate({ member: number, on: true }, { onSuccess: () => desk.say(`${first} is muted. You can undo it under Muted, beside the feed.`, true), onError: failed })}>Mute {first}</MenuItem>
        )}
        {canReport && <MenuItem icon="flag" onSelect={() => desk.report!(post)}>Report post</MenuItem>}
        {post.reports && <MenuItem icon="shield-check" onSelect={() => clear.mutate(undefined, { onSuccess: () => desk.say("Kept. Its reports are cleared.", true), onError: failed })}>Keep post, clear reports</MenuItem>}
        {post.canDelete && <MenuItem icon="trash" onSelect={onDelete}>Delete post</MenuItem>}
      </MenuPanel>
    </Menu>
  );
}
