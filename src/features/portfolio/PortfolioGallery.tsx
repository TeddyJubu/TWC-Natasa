// The canvas's gallery of three across: a member's photos of her own work. `onRemove` puts a Remove on each (her own page).
import { IconButton, Icon, Img } from "@/ui";
import type { PortfolioPhoto } from "./portfolio";

export function PortfolioGallery({ photos, label, removing, onRemove }: {
  photos: PortfolioPhoto[]; label: string; removing?: number; onRemove?: (photo: PortfolioPhoto) => void;
}) {
  return (
    <ul className="air-gallery" aria-label={label}>
      {photos.map((p) => (
        <li key={p.id}>
          <Img src={p.url} alt={p.alt} loading="lazy" />
          {onRemove && (
            <IconButton label={`Remove photo: ${p.alt}`} look="corner" lean="turn" busy={removing === p.id} className="air-gallery__x" onClick={() => onRemove(p)}>
              <Icon name="x" className="size-3.5" />
            </IconButton>
          )}
        </li>
      ))}
    </ul>
  );
}
