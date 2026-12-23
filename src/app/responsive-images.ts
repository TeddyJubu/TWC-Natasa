// Resized WebP variants of the site's photography, as `srcset` strings; the original stays the `src`. Variants were
// made with `cwebp -q 76 -m 6 -resize W 0`; regenerate them if an original changes. A `sizes` value is the width the
// photo is *drawn* at, which is wider than its box where `object-cover` crops the sides, so no variant is ever upscaled.
import heroRock from "@/assets/photography/home/hero-rock.webp";
import heroRock960 from "@/assets/photography/home/hero-rock-960.webp";
import heroRock1280 from "@/assets/photography/home/hero-rock-1280.webp";
import heroRock1600 from "@/assets/photography/home/hero-rock-1600.webp";
import panorama from "@/assets/illustrations/brooklyn-panorama.webp";
import panorama1000 from "@/assets/illustrations/brooklyn-panorama-1000.webp";
import panorama1500 from "@/assets/illustrations/brooklyn-panorama-1500.webp";
import event800 from "@/assets/photography/event-800.webp";
import event from "@/assets/photography/event.jpg";
import lic480 from "@/assets/photography/neighborhood-lic-480.webp";
import sunnyside480 from "@/assets/photography/neighborhood-sunnyside-480.webp";
import astoria480 from "@/assets/photography/neighborhood-astoria-480.webp";
import jacksonHeights480 from "@/assets/photography/neighborhood-jackson-heights-480.webp";
import elmhurst480 from "@/assets/photography/neighborhood-elmhurst-480.webp";
import forestHills480 from "@/assets/photography/neighborhood-forest-hills-480.webp";
import regoPark480 from "@/assets/photography/neighborhood-rego-park-480.webp";

/**
 * Home hero (1920×1280, 3:2) at `scale-110` in the `wrap` column: 358/440 on phones (taller than 3:2, so cover draws
 * it about 2× the column's width), 16/10 from sm and 1312/600 from lg (both wider, so 1.1× the column).
 */
export const heroRockSrcSet = `${heroRock960} 960w, ${heroRock1280} 1280w, ${heroRock1600} 1600w, ${heroRock} 1920w`;
export const heroRockSizes = "(min-width: 90rem) 1444px, (min-width: 64rem) calc(110vw - 141px), (min-width: 40rem) calc(110vw - 35px), calc(203vw - 65px)";

/** Photo feature card: one of three columns from md up. */
export const eventSrcSet = `${event800} 800w, ${event} 1280w`;
export const eventSizes = "(min-width: 48rem) 33vw, 100vw";
/** The founder band's small polaroid: half of a 350/440/540px frame, less its padding. */
export const eventPolaroidSizes = "(min-width: 80rem) 270px, (min-width: 64rem) 220px, 175px";

/** Neighborhood photos: 480w WebP, then the 816px original. */
const hood480 = { lic: lic480, sunnyside: sunnyside480, astoria: astoria480, "jackson-heights": jacksonHeights480, elmhurst: elmhurst480, "forest-hills": forestHills480, "rego-park": regoPark480 };
export const neighborhoodSrcSet = (slug: keyof typeof hood480, original: string) => `${hood480[slug]} 480w, ${original} 816w`;

/** The site footer's engraving (the owner's, 2026-12-23; 2000×460, its sky cut and its paper pure white): edge to edge,
 *  and on phones 200px tall and cropped, so drawn 870px wide. */
export { panorama };
export const panoramaSrcSet = `${panorama1000} 1000w, ${panorama1500} 1500w, ${panorama} 2000w`;
export const panoramaSizes = "(max-width: 640px) 870px, 100vw";
