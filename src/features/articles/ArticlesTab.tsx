// A member's profile tab "Articles" (Lexicon spec §3, "Articles and socials"): her published articles, newest first,
// each linking to its own page. For T-C to mount on the profile with her member page's slug. Her Instagram and
// LinkedIn posts are not here (out of scope for SYE-61).
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { memberArticlesQuery } from "./queries";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

export function ArticlesTab({ slug, name, own = false }: { slug: string; name: string; own?: boolean }) {
  const list = useQuery(memberArticlesQuery(slug));
  if (list.isPending) return <p role="status" className="text-sm">Loading articles…</p>;
  if (list.isError) return <p className="text-sm">Articles couldn’t load. Please try again.</p>;
  if (!list.data.length) {
    return own
      ? <p className="text-sm">You haven’t published an article yet. <Link to="/my-articles" className="twc-link">Write one</Link>.</p>
      : <p className="text-sm">{name} hasn’t published an article yet.</p>;
  }
  return (
    <ul className="flex flex-col">
      {list.data.map((a) => (
        <li key={a.id} className="flex flex-col gap-1 border-t border-sb-ink py-4 [overflow-wrap:anywhere]">
          <Link to="/articles/$slug" params={{ slug: a.slug }} className="twc-link twc-hit twc-words font-serif text-2xl leading-tight">{a.title}</Link>
          {a.publishedAt && <time dateTime={a.publishedAt} className="text-sm">{day(a.publishedAt)}</time>}
          {a.excerpt && <p className="twc-measure text-[15px]/[1.5]">{a.excerpt}</p>}
        </li>
      ))}
    </ul>
  );
}
