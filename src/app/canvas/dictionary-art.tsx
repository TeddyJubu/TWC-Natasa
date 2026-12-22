// The Star dictionary's drawings, from the owner's design (2026-12-22): a round seal for each constellation and a small line
// symbol for each club word, inline SVG so a word carries no image file. Decorative (the caller marks them aria-hidden): the
// words beside them say the same in text. Colours are SVG attributes, never style attributes (DESIGN.md, the CSP).
import { useId, type ReactNode } from "react";

type Short = "NB" | "WQ" | "SB" | "UP" | "DT";

/** A seal's gradient (three stops), its two curved labels and its figure: the constellation's own lines (stroked) and stars (filled). */
const SEALS: Record<Short, { stops: [string, string, string]; top: string; bottom: string; figure: [d: string, filled: boolean][] }> = {
  NB: {
    stops: ["#b8f0c8","#a9d8ff","#e3c4ff"] as [string, string, string],
    top: "PLEIADES", bottom: "NORTH BROOKLYN",
    figure: [
      ["M41 45L50 40L58 45L54 55L45 57Z", false],
      ["M41 41.8Q41.5 44.5 44.2 45Q41.5 45.5 41 48.2Q40.5 45.5 37.8 45Q40.5 44.5 41 41.8Z", true],
      ["M50 36Q50.6 39.4 54 40Q50.6 40.6 50 44Q49.4 40.6 46 40Q49.4 39.4 50 36Z", true],
      ["M58 41.8Q58.5 44.5 61.2 45Q58.5 45.5 58 48.2Q57.5 45.5 54.8 45Q57.5 44.5 58 41.8Z", true],
      ["M54 52Q54.5 54.5 57 55Q54.5 55.5 54 58Q53.5 55.5 51 55Q53.5 54.5 54 52Z", true],
      ["M45 53.6Q45.5 56.5 48.4 57Q45.5 57.5 45 60.4Q44.5 57.5 41.6 57Q44.5 56.5 45 53.6Z", true],
      ["M61 50.6Q61.4 52.6 63.4 53Q61.4 53.4 61 55.4Q60.6 53.4 58.6 53Q60.6 52.6 61 50.6Z", true],
    ],
  },
  WQ: {
    stops: ["#d6c2ff","#9d8cff","#ffb8e4"] as [string, string, string],
    top: "LYRA", bottom: "WESTERN QUEENS",
    figure: [
      ["M50 34L45 48L55 46L58 61L48 63L45 48", false],
      ["M45 45.2Q45.4 47.6 47.8 48Q45.4 48.4 45 50.8Q44.6 48.4 42.2 48Q44.6 47.6 45 45.2Z", true],
      ["M55 43.2Q55.4 45.6 57.8 46Q55.4 46.4 55 48.8Q54.6 46.4 52.2 46Q54.6 45.6 55 43.2Z", true],
      ["M58 58.2Q58.4 60.6 60.8 61Q58.4 61.4 58 63.8Q57.6 61.4 55.2 61Q57.6 60.6 58 58.2Z", true],
      ["M48 60.2Q48.4 62.6 50.8 63Q48.4 63.4 48 65.8Q47.6 63.4 45.2 63Q47.6 62.6 48 60.2Z", true],
      ["M50.0 25.0L50.6 31.5L53.5 29.5L51.5 32.4L58.0 33.0L51.5 33.6L53.5 36.5L50.6 34.5L50.0 41.0L49.4 34.5L46.5 36.5L48.5 33.6L42.0 33.0L48.5 32.4L46.5 29.5L49.4 31.5Z", true],
    ],
  },
  SB: {
    stops: ["#c8e6ff","#93bbff","#e0f4ff"] as [string, string, string],
    top: "CASSIOPEIA", bottom: "BROWNSTONE BROOKLYN",
    figure: [
      ["M33 44L42 58L50 47L58 58L67 44", false],
      ["M33 40.6Q33.5 43.5 36.4 44Q33.5 44.5 33 47.4Q32.5 44.5 29.6 44Q32.5 43.5 33 40.6Z", true],
      ["M42 54.8Q42.5 57.5 45.2 58Q42.5 58.5 42 61.2Q41.5 58.5 38.8 58Q41.5 57.5 42 54.8Z", true],
      ["M50 43.2Q50.6 46.4 53.8 47Q50.6 47.6 50 50.8Q49.4 47.6 46.2 47Q49.4 46.4 50 43.2Z", true],
      ["M58 54.8Q58.5 57.5 61.2 58Q58.5 58.5 58 61.2Q57.5 58.5 54.8 58Q57.5 57.5 58 54.8Z", true],
      ["M67 40.6Q67.5 43.5 70.4 44Q67.5 44.5 67 47.4Q66.5 44.5 63.6 44Q66.5 43.5 67 40.6Z", true],
    ],
  },
  UP: {
    stops: ["#ffdcae","#ffb78f","#fff0bf"] as [string, string, string],
    top: "ANDROMEDA", bottom: "UPTOWN MANHATTAN",
    figure: [
      ["M32 60L41 55L50 50L59 46L68 40M50 50L54 60L61 64", false],
      ["M32 57.2Q32.4 59.6 34.8 60Q32.4 60.4 32 62.8Q31.6 60.4 29.2 60Q31.6 59.6 32 57.2Z", true],
      ["M41 52Q41.5 54.5 44 55Q41.5 55.5 41 58Q40.5 55.5 38 55Q40.5 54.5 41 52Z", true],
      ["M50 46.2Q50.6 49.4 53.8 50Q50.6 50.6 50 53.8Q49.4 50.6 46.2 50Q49.4 49.4 50 46.2Z", true],
      ["M59 43Q59.5 45.5 62 46Q59.5 46.5 59 49Q58.5 46.5 56 46Q58.5 45.5 59 43Z", true],
      ["M68 36.6Q68.5 39.5 71.4 40Q68.5 40.5 68 43.4Q67.5 40.5 64.6 40Q67.5 39.5 68 36.6Z", true],
      ["M54 57.4Q54.4 59.6 56.6 60Q54.4 60.4 54 62.6Q53.6 60.4 51.4 60Q53.6 59.6 54 57.4Z", true],
      ["M61 61.4Q61.4 63.6 63.6 64Q61.4 64.4 61 66.6Q60.6 64.4 58.4 64Q60.6 63.6 61 61.4Z", true],
    ],
  },
  DT: {
    stops: ["#ffc6dd","#f59fc4","#e9cbff"] as [string, string, string],
    top: "VEGA", bottom: "DOWNTOWN MANHATTAN",
    figure: [
      ["M36 38Q36.3 39.7 38 40Q36.3 40.3 36 42Q35.7 40.3 34 40Q35.7 39.7 36 38Z", true],
      ["M64 35.8Q64.4 37.6 66.2 38Q64.4 38.4 64 40.2Q63.6 38.4 61.8 38Q63.6 37.6 64 35.8Z", true],
      ["M38 60Q38.3 61.7 40 62Q38.3 62.3 38 64Q37.7 62.3 36 62Q37.7 61.7 38 60Z", true],
      ["M63 60.6Q63.4 62.6 65.4 63Q63.4 63.4 63 65.4Q62.6 63.4 60.6 63Q62.6 62.6 63 60.6Z", true],
      ["M50.0 35.0L51.1 47.2L56.6 43.4L52.8 48.9L65.0 50.0L52.8 51.1L56.6 56.6L51.1 52.8L50.0 65.0L48.9 52.8L43.4 56.6L47.2 51.1L35.0 50.0L47.2 48.9L43.4 43.4L48.9 47.2Z", true],
    ],
  },
};

const INK = "#151414";

/** One round seal. Its gradient and text-path ids are made from `useId`, so the dictionary can stand twice on a page. */
export function Seal({ short }: { short: Short }) {
  const id = useId().replace(/[^\w-]/g, "");
  const s = SEALS[short];
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" className="twc-dict__seal">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={s.stops[0]} /><stop offset=".5" stopColor={s.stops[1]} /><stop offset="1" stopColor={s.stops[2]} />
        </linearGradient>
        <radialGradient id={`${id}-bs`} cx=".32" cy=".26" r=".6">
          <stop offset="0" stopColor="#fff" stopOpacity=".85" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <path id={`${id}-ta`} d="M20 50a30 30 0 0 1 60 0" />
        <path id={`${id}-tb`} d="M14 50a36 36 0 0 0 72 0" />
      </defs>
      <circle cx="50" cy="50" r="48" fill={`url(#${id}-bg)`} />
      <circle cx="50" cy="50" r="48" fill={`url(#${id}-bs)`} />
      <circle cx="50" cy="50" r="47" fill="none" stroke="rgba(21,20,20,.35)" strokeWidth="1" />
      <circle cx="50" cy="50" r="38" fill="none" stroke={INK} strokeWidth=".8" />
      <text fontSize="7.5" fontWeight="700" letterSpacing="1.6" fill={INK} fontFamily="Archivo,sans-serif"><textPath href={`#${id}-ta`} startOffset="50%" textAnchor="middle">{s.top}</textPath></text>
      <text fontSize="6" fontWeight="600" letterSpacing="1.1" fill={INK} fontFamily="Archivo,sans-serif"><textPath href={`#${id}-tb`} startOffset="50%" textAnchor="middle">{s.bottom}</textPath></text>
      {s.figure.map(([d, filled]) => (filled ? <path key={d} d={d} fill={INK} /> : <path key={d} d={d} fill="none" stroke={INK} strokeWidth=".9" />))}
    </svg>
  );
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
