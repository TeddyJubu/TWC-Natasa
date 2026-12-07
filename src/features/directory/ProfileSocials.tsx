// The socials half of the profile's "Articles and socials" tab (Lexicon spec §3): her website and the social links she
// stored in her lexicon (Instagram, LinkedIn), each opening in a new tab. None set, nothing drawn. Her latest posts
// from those networks are not read: the club holds no Instagram or LinkedIn connection.
import { safeHref } from "@/index";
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
          <a href={l.href} target="_blank" rel="noopener noreferrer" className="twc-btn twc-btn--sm twc-btn--outline">
            {l.label} <span aria-hidden>↗</span><span className="sr-only"> (opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
