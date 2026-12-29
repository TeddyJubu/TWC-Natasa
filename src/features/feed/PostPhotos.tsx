// A post's photos in its card: one full width, two side by side, three or four in a grid. Each opens over the page
// (`onLook`); its link still opens the file itself, which is all it does on a public post's page.
import { ring } from "@/app/layout/app-classes";
import { cn } from "@/index";
import { Icon, Img } from "@/ui";
import type { FeedPhoto } from "./queries";

export function PostPhotos({ photos, from, onLook }: { photos: FeedPhoto[]; from: string; onLook?: (at: number) => void }) {
  const n = photos.length;
  return (
    <div className={cn("air-entry-media", `is-${n}`)}>
      {photos.map((p, i) => (
        <a key={p.url} href={p.url} target="_blank" rel="noopener" className={ring} {...(onLook && { "aria-haspopup": "dialog" as const })}
          onClick={(e) => { if (onLook && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); onLook(i); } }}>
          <Img src={p.url} alt={p.alt || `Photo ${i + 1} of ${n} from ${from}`} loading="lazy" decoding="async"
            fallback={<span role="img" aria-label={p.alt || `Photo ${i + 1} of ${n} from ${from}`} className="air-entry-gone"><Icon name="image" /></span>} />
          <span className="sr-only"> (opens full size)</span>
        </a>
      ))}
    </div>
  );
}
