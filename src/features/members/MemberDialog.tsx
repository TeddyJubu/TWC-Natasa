import * as React from "react";
import { safeHref, type MemberProfile } from "@/index";
import { Dialog, Img, TextAnchor } from "@/ui";

const label = "text-xs font-medium uppercase text-sb-muted";

/**
 * A member's facts over the signed-in page: /feed's new members and /account's introductions open it. `member` null
 * keeps it closed. The design system's own MemberDialog is its package's, for a project that attaches it.
 */
export function MemberDialog({ member: current, onClose }: { member: MemberProfile | null; onClose: () => void }) {
  // Keep the last member while the dialog closes, so it never paints empty.
  const [member, setMember] = React.useState(current);
  if (current && current !== member) setMember(current);
  if (!member) return null;
  const role = [member.role, member.business].filter(Boolean).join(" · ");
  const bio = member.bio.trim();
  const lookingFor = member.lookingFor.trim();
  const website = member.website?.trim();
  const href = website ? safeHref(website) : undefined;
  return (
    <Dialog open={current !== null} onClose={onClose} size="lg" title={member.name} label={`${member.name}, member profile`}>
      {(role || member.neighborhood) && (
        <div className="flex flex-col gap-2 text-sb-muted">
          {role && <p>{role}</p>}
          {member.neighborhood && <p className={label}>{member.neighborhood}</p>}
        </div>
      )}
      {member.logo && <Img src={member.logo} alt={`${member.business || member.name} logo`} className="h-16 w-auto max-w-[12rem] object-contain" />}
      {bio && <p className="text-base leading-relaxed text-sb-muted">{bio}</p>}
      {lookingFor && (
        <div className="border-t border-air-rule pt-5">
          <p className={label}>Looking to meet</p>
          <p className="mt-2 font-serif text-xl leading-snug sm:text-2xl">{lookingFor}</p>
        </div>
      )}
      {website && (
        <div className="border-t border-air-rule pt-5">
          <p className={label}>Website</p>
          {href
            ? <TextAnchor href={href} newTab className="mt-2 inline-block text-base break-all">{href.replace(/^https?:\/\//i, "").replace(/\/$/, "")}</TextAnchor>
            : <p className="mt-2 text-base break-all">{website}</p>}
        </div>
      )}
    </Dialog>
  );
}
