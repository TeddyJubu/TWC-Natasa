import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { MemberProfile } from "@/index";
import { introsQuery, viewerQuery } from "@/features/members/queries";
import { LockedWording } from "@/features/membership/LockedWording";
import { Avatar, LoadError, OpenRow, Section } from "@/ui";

/** Introductions to other members, a row each: her portrait, her name, her craft and where. It opens the page's MemberDialog. Approved members only. */
export function IntroductionsSection({ userId, neighborhood: n, onOpen }: {
  userId: string;
  /** Her neighborhood, or null when she hasn't chosen one. */
  neighborhood: string | null;
  onOpen: (member: MemberProfile) => void;
}) {
  const introsState = useQuery({ ...introsQuery(userId, n), placeholderData: keepPreviousData });
  const intros = introsState.data ?? [];
  const locked = useQuery(viewerQuery).data?.locked?.directory;
  return (
    <Section id="introductions" look="card" icon="users" eyebrow={n ? `${n} first` : "Across the constellation"} title="Introductions"
      subtitle={n ? `Neighbors from ${n} first, then across the constellation.` : "Neighbors from across the constellation."}>
      {locked ? <p className="me-end"><LockedWording text={locked} /></p> : introsState.isError && <LoadError message="We couldn’t load your introductions." error={introsState.error} onRetry={() => introsState.refetch()} />}
      {locked ? null : introsState.isSuccess && intros.length === 0 ? (
        <p className="me-end">No introductions yet. As more neighbors join the directory, they’ll appear here.</p>
      ) : intros.length > 0 && (
        <ul className="me-intros">
          {intros.map((m) => (
            <li key={m.id}><OpenRow media={<Avatar name={m.name} src={m.image} />} title={m.name} note={[m.specialty || m.role, m.area].filter(Boolean).join(" · ")} onClick={() => onOpen(m)} /></li>
          ))}
        </ul>
      )}
    </Section>
  );
}
