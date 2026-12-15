import serifFont from "@/assets/fonts/instrument-serif/instrument-serif-latin-400-normal.woff2";
import serifItalicFont from "@/assets/fonts/instrument-serif/instrument-serif-latin-400-italic.woff2";
import monoFont from "@/assets/fonts/airmail/ibm-plex-mono-latin-500-normal.woff2";

/** URL of the Instrument Serif (Latin, normal) WOFF2, the face of nearly every live page's h1, identical to the one `styles.css` loads, for `<link rel="preload">`. */
export const serifFontUrl: string = serifFont;

/** URL of the IBM Plex Mono 500 (Latin) WOFF2, the face of every live page's labels, nav and footer columns, identical to the one
 * `styles.css` loads, for `<link rel="preload">`: found only after layout, it arrived after the first paint and its wider
 * glyphs moved the page under the reader (CLS 0.09 on a phone /membership). */
export const monoFontUrl: string = monoFont;

/** URL of the Instrument Serif italic (Latin) WOFF2, the `<i>` word in most live h1s ("Log in to your <i>constellation</i>"):
 * the synthetic fallback italic is wider, so a heading drawn before it arrived wrapped and then moved (CLS 0.14 on a phone /auth). */
export const serifItalicFontUrl: string = serifItalicFont;
