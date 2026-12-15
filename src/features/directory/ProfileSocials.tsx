// The socials half of the profile's "Articles and socials" tab (Lexicon spec §3): her website and the social links she
// stored in her lexicon (Instagram, LinkedIn), each opening in a new tab. None set, nothing drawn. Her latest posts
// from those networks are not read: the club holds no Instagram or LinkedIn connection.
import { safeHref } from "@/index";
import { ButtonAnchor } from "@/ui";
import type { LexiconProfile } from "./lexicon-shape";

export function ProfileSocials({ profile, name }: { profile: Pick<LexiconProfile, "website" | "socials">; name: string }) {
  const links = [
    ...(profile.website ? [{ label: "Website", url: profile.website }] : []),
    ...(profile.socials ?? []),
  ].flatMap((l) => {
    const href = safeHref(l.url);
    return href ? [{ label: l.label, href }] : [];
  });
  if (!links.length) return null;
  return (
    <ul aria-label={`${name}’s links`} className="mb-6 flex flex-wrap gap-2.5">
      {links.map((l) => (
        <li key={l.label}>
          <ButtonAnchor href={l.href} newTab variant="outline" size="caps">
            {l.label} <span aria-hidden>↗</span>
          </ButtonAnchor>
        </li>
      ))}
    </ul>
  );
}
