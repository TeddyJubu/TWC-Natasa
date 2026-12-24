// The Star dictionary's pictures: the owner's round seal for each constellation (her artwork, 2026-12-24, over the drawn
// seals of 2026-12-22; originals in docs/design-canvas/seals/, here at 192px for the 64px it is shown at), and a small line
// symbol for each club word, inline SVG. Decorative (empty alt, aria-hidden): the words beside them say the same in text.
// Colours are SVG attributes, never style attributes (DESIGN.md, the CSP).
import type { ReactNode } from "react";
import { Img } from "@/ui";
import andromeda from "@/assets/seals/andromeda.webp";
import cassiopeia from "@/assets/seals/cassiopeia.webp";
import lyra from "@/assets/seals/lyra.webp";
import pleiades from "@/assets/seals/pleiades.webp";
import vega from "@/assets/seals/vega.webp";

const SEALS = { NB: pleiades, WQ: lyra, SB: cassiopeia, UP: andromeda, DT: vega };

/** One round seal: its constellation's stars, with its star's name and its area lettered round them. */
export function Seal({ short }: { short: keyof typeof SEALS }) {
  return <Img src={SEALS[short]} alt="" width={64} height={64} loading="lazy" decoding="async" draggable={false} className="twc-dict__seal" />;
}

/** The ten club words' symbols, in the dictionary's order, drawn in `currentColor` on a 32 unit square. */
const SYMBOLS: Record<string, ReactNode> = {
  "Constellation": <><path d="M6 26L13 15L19 7L27 12" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="1.6 2"/><path d="M6 23Q6.5 25.5 9 26Q6.5 26.5 6 29Q5.5 26.5 3 26Q5.5 25.5 6 23ZM13 12.4Q13.4 14.6 15.6 15Q13.4 15.4 13 17.6Q12.6 15.4 10.4 15Q12.6 14.6 13 12.4ZM19 3.6Q19.5 6.5 22.4 7Q19.5 7.5 19 10.4Q18.5 7.5 15.6 7Q18.5 6.5 19 3.6ZM27 9.6Q27.4 11.6 29.4 12Q27.4 12.4 27 14.4Q26.6 12.4 24.6 12Q26.6 11.6 27 9.6Z" fill="currentColor"/></>,
  "Star": <><path d="M16 5Q17.4 14.6 27 16Q17.4 17.4 16 27Q14.6 17.4 5 16Q14.6 14.6 16 5Z" fill="currentColor"/></>,
  "First light": <><path d="M16 8Q17.1 14.9 24 16Q17.1 17.1 16 24Q14.9 17.1 8 16Q14.9 14.9 16 8Z" fill="currentColor"/><circle cx="28.0" cy="16.0" r="1.2" fill="currentColor"/><circle cx="26.4" cy="22.0" r="1.2" fill="currentColor"/><circle cx="22.0" cy="26.4" r="1.2" fill="currentColor"/><circle cx="16.0" cy="28.0" r="1.2" fill="currentColor"/><circle cx="10.0" cy="26.4" r="1.2" fill="currentColor"/><circle cx="5.6" cy="22.0" r="1.2" fill="currentColor"/><circle cx="4.0" cy="16.0" r="1.2" fill="currentColor"/><circle cx="5.6" cy="10.0" r="1.2" fill="currentColor"/><circle cx="10.0" cy="5.6" r="1.2" fill="currentColor"/><circle cx="16.0" cy="4.0" r="1.2" fill="currentColor"/><circle cx="22.0" cy="5.6" r="1.2" fill="currentColor"/><circle cx="26.4" cy="10.0" r="1.2" fill="currentColor"/></>,
  "Keeper": <><circle cx="16" cy="16" r="10" fill="none" stroke="currentColor" strokeWidth="1.2"/><circle cx="16" cy="16" r="7" fill="none" stroke="currentColor" strokeWidth=".8"/><path d="M16.0 3.0L16.9 13.8L21.7 10.3L18.2 15.1L29.0 16.0L18.2 16.9L21.7 21.7L16.9 18.2L16.0 29.0L15.1 18.2L10.3 21.7L13.8 16.9L3.0 16.0L13.8 15.1L10.3 10.3L15.1 13.8Z" fill="currentColor"/></>,
  "Bright star": <><path d="M16.0 2.0L17.1 13.2L22.1 9.9L18.8 14.9L30.0 16.0L18.8 17.1L22.1 22.1L17.1 18.8L16.0 30.0L14.9 18.8L9.9 22.1L13.2 17.1L2.0 16.0L13.2 14.9L9.9 9.9L14.9 13.2Z" fill="currentColor"/></>,
  "Star call": <><path d="M16 15Q17.0 21.0 23 22Q17.0 23.0 16 29Q15.0 23.0 9 22Q15.0 21.0 16 15Z" fill="currentColor"/><path d="M8 11a11 11 0 0 1 16 0M11 14a7 7 0 0 1 10 0" fill="none" stroke="currentColor" strokeWidth="1.2"/></>,
  "Morning orbit": <><path d="M8 22a8 8 0 0 1 16 0Z" fill="currentColor"/><path d="M3 24.5H29M5 27.5H27M25.5 16.5L28.1 15M21.5 12.5L23 9.9M16 11V8M10.5 12.5L9 9.9M6.5 16.5L3.9 15" fill="none" stroke="currentColor" strokeWidth="1.2"/></>,
  "Evening orbit": <><path d="M19 5a12 12 0 1 0 8 19A10 10 0 0 1 19 5Z" fill="currentColor"/><path d="M24 6Q24.6 9.4 28 10Q24.6 10.6 24 14Q23.4 10.6 20 10Q23.4 9.4 24 6Z" fill="currentColor"/></>,
  "Star map": <><rect x="4" y="4" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6"/><path d="M9 21L15 14L23 10" fill="none" stroke="currentColor" strokeWidth=".8" strokeDasharray="1.4 1.6"/><path d="M9 18Q9.5 20.5 12 21Q9.5 21.5 9 24Q8.5 21.5 6 21Q8.5 20.5 9 18ZM15 11.6Q15.4 13.6 17.4 14Q15.4 14.4 15 16.4Q14.6 14.4 12.6 14Q14.6 13.6 15 11.6ZM23 6.8Q23.5 9.5 26.2 10Q23.5 10.5 23 13.2Q22.5 10.5 19.8 10Q22.5 9.5 23 6.8ZM22 20Q22.3 21.7 24 22Q22.3 22.3 22 24Q21.7 22.3 20 22Q21.7 21.7 22 20Z" fill="currentColor"/></>,
  "Brightest star": <><path d="M16.0 6.0L16.8 14.0L20.4 11.6L18.0 15.2L26.0 16.0L18.0 16.8L20.4 20.4L16.8 18.0L16.0 26.0L15.2 18.0L11.6 20.4L14.0 16.8L6.0 16.0L14.0 15.2L11.6 11.6L15.2 14.0Z" fill="currentColor"/><path d="M27.5 16H30.5M26.6 20.4L29.4 21.5M24.1 24.1L26.3 26.3M20.4 26.6L21.5 29.4M16 27.5V30.5M11.6 26.6L10.5 29.4M7.9 24.1L5.7 26.3M5.4 20.4L2.6 21.5M4.5 16H1.5M5.4 11.6L2.6 10.5M7.9 7.9L5.7 5.7M11.6 5.4L10.5 2.6M16 4.5V1.5M20.4 5.4L21.5 2.6M24.1 7.9L26.3 5.7M26.6 11.6L29.4 10.5" fill="none" stroke="currentColor" strokeWidth=".9"/></>,
};

export function WordSymbol({ word }: { word: string }) {
  return <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" className="twc-dict__symbol">{SYMBOLS[word]}</svg>;
}
