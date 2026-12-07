// An admin lifts a member's article allowance for this month (SYE-61), from her Details on People: the one place that
// reaches a member who can't publish at all yet (a Guest, whose allowance is none), since her drafts are hers alone.
import { useLiftArticleLimit } from "./mutations";

export function ArticleLimitLift({ memberId, name, className }: { memberId: string; name: string; className?: string }) {
  const lift = useLiftArticleLimit();
  return (
    <div className={className}>
      <button type="button" className="twc-btn twc-btn--outline twc-btn--sm" disabled={lift.isPending || lift.isSuccess} onClick={() => lift.mutate(memberId)}>
        {lift.isSuccess ? `${name} may publish without a limit this month` : `Lift ${name}’s article limit this month`}
      </button>
      {lift.error && <p role="alert" className="mt-2 text-sm">{lift.error.message}</p>}
    </div>
  );
}
