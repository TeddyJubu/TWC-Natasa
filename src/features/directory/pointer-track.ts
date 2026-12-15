// Where the mouse last moved on the page, for every Lexicon card: an enter at that spot came to a resting pointer (the
// card was drawn or scrolled under it), an enter anywhere else is the pointer crossing in. Listening starts when this
// module loads, before the first card is drawn, so the first crossing onto a card already has a spot to compare with.
let last: { x: number; y: number } | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") last = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true });
}

/** Did this enter come with the pointer moving? With no move seen yet, the event's own movement says (a boundary event
 *  from a layout change or a scroll has none). The enter comes before the move that carried the pointer in, so `last`
 *  is still where it was before. */
export function enteredMoving(e: { clientX: number; clientY: number; movementX?: number; movementY?: number }) {
  if (last) return last.x !== e.clientX || last.y !== e.clientY;
  return !!(e.movementX || e.movementY);
}

/** For tests: as a fresh page, with no move seen. */
export function forgetPointer() { last = null; }
