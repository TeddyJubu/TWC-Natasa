// Follow / Following (owner's decision, 2026-12-21; migration 0087): one button for another member's profile and her card
// in the directory. It draws only when the server could take the follow, as far as the browser knows: a member whose plan
// reads the directory, in the same constellation as the member (a post stays in its writer's constellation, so only
// those can be followed). The server decides again and refuses the rest. Following is private: nothing tells the member.
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { viewerQuery } from "@/features/members/queries";
import type { ConId } from "@/features/directory/constellations";
import { Button } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import { setFollowFn } from "./fns";
import { followsQuery } from "./queries";

const first = (name: string) => name.trim().split(/\s+/)[0] || name;

export function FollowButton({ member, className }: {
  /** The member whose profile or card this is: her number finds her, her constellation says whether this reader shares it. */
  member: { name: string; catalogueNumber: number; constellation?: ConId };
  className?: string;
}) {
  const qc = useQueryClient();
  const viewer = useQuery(viewerQuery).data;
  const can = !!viewer && viewer.member && !viewer.locked?.directory && !!viewer.constellation && viewer.constellation === member.constellation;
  const follows = useQuery({ ...followsQuery, ...(can ? {} : { enabled: false }) });
  const [said, setSaid] = React.useState("");
  const change = useMutation({
    mutationFn: (on: boolean) => setFollowFn({ data: { member: member.catalogueNumber, on } }),
    onSuccess: ({ following }) => {
      qc.setQueryData<number[]>(followsQuery.queryKey, (list = []) => (following ? [...new Set([...list, member.catalogueNumber])] : list.filter((n) => n !== member.catalogueNumber)));
      // The Following tab's pages read again; the whole feed is not touched.
      void qc.invalidateQueries({ queryKey: ["feed", "following"] });
      setSaid(following ? `You follow ${first(member.name)}.` : `You no longer follow ${first(member.name)}.`);
    },
  });
  if (!can || !Array.isArray(follows.data)) return null;
  const was = follows.data.includes(member.catalogueNumber);
  const following = change.isPending ? change.variables ?? was : was;
  return (
    <>
      <Button
        variant={following ? "primary" : "outline"} size="compact" className={className} busy={change.isPending}
        onClick={() => { setSaid(""); change.mutate(!following); }}
      >
        {following ? "Following" : "Follow"}<span className="sr-only"> {following ? `${member.name}. Press to stop following.` : member.name}</span>
      </Button>
      <span role="status" className="sr-only">{said}</span>
      {change.isError && <span role="alert" className="twc-error">{errorMessage(change.error)}</span>}
    </>
  );
}
