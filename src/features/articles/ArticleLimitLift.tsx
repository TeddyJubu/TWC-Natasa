// An admin lifts a member's article allowance for this month (SYE-61), from her Details on People: the one place that
// reaches a member who can't publish at all yet (a Guest, whose allowance is none), since her drafts are hers alone.
import { Button, FormAlert } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import { useLiftArticleLimit } from "./mutations";

export function ArticleLimitLift({ memberId, name, className }: { memberId: string; name: string; className?: string }) {
  const lift = useLiftArticleLimit();
  return (
    <div className={className}>
      <Button variant="outline" size="caps" busy={lift.isPending} done={lift.isSuccess} disabled={lift.isSuccess} onClick={() => lift.mutate(memberId)}>
        {lift.isSuccess ? `${name} may publish without a limit this month` : `Lift ${name}’s article limit this month`}
      </Button>
      {lift.error && <FormAlert className="mt-2">{errorMessage(lift.error)}</FormAlert>}
    </div>
  );
}
