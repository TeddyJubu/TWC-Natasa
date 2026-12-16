import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { MemberProfile } from "@/index";
import { introsQuery } from "@/features/members/queries";
import { Empty, LoadError, Section, Stamp } from "@/ui";
import { welcomedInWording } from "@/features/membership/plans";
import { Locked } from "./shared";

/** Introductions to other members as a strip of the directory’s cards; each opens the page's MemberDialog. */
export function IntroductionsSection({
  userId, approved, applied, declined, neighborhood: n, onOpen,
}: {
  userId: string;
  approved: boolean;
  /** She has an application on file, so the locked panel needn't offer /join. */
  applied: boolean;
  declined: boolean;
  /** Her neighborhood, or null when she hasn't chosen one. */
  neighborhood: string | null;
  onOpen: (member: MemberProfile) => void;
}) {
  const introsState = useQuery({ ...introsQuery(userId, n), ...(approved ? {} : { enabled: false }), placeholderData: keepPreviousData });
  const intros = introsState.data ?? [];

  return (
    <Section id="introductions" title="Introductions" subtitle={n ? `Neighbors from ${n} first, then across the constellation.` : "Neighbors from across the constellation."}>
      {!approved ? <Locked applied={applied} declined={declined} line={welcomedInWording("Introductions", true)} /> : (
        <>
          {introsState.isError && <LoadError message="We couldn’t load your introductions." onRetry={() => introsState.refetch()} />}
          {introsState.isSuccess && intros.length === 0 ? (
            <Empty>No introductions yet. As more neighbors join the directory, they’ll appear here.</Empty>
          ) : intros.length > 0 && (
            // The strip has no ground of its own, so one introduction is one card, never a lone card in an empty panel.
            <div className="air-sheet air-sheet--strip">
              {intros.map((m) => <Stamp key={m.id} member={m} label={`View ${m.name}’s profile`} onClick={() => onOpen(m)} />)}
            </div>
          )}
        </>
      )}
    </Section>
  );
}
