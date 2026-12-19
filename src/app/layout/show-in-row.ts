// A header's row of links that slides where it doesn't fit: the site header's (AppLayout) and the member header's (AirShell).

/** The widest the link row's edge fade gets (`.twc-nav` in twc.css). */
const NAV_FADE = 44;

/** Scrolls the link row until `link` is in view, clear of the fades; the last one (the pill) by going to the row's end. */
export function showInRow(nav: HTMLElement, link: Element) {
  if (nav.scrollWidth <= nav.clientWidth) return;
  const a = link.getBoundingClientRect(), row = nav.getBoundingClientRect();
  if (!a.width) return; // a link left to the footer on a phone
  if (link === nav.lastElementChild) nav.scrollLeft = nav.scrollWidth;
  else if (a.left < row.left + (nav.scrollLeft > 0 ? NAV_FADE : 0) || a.right > row.right - NAV_FADE) nav.scrollLeft += a.left + a.width / 2 - (row.left + row.width / 2);
}
