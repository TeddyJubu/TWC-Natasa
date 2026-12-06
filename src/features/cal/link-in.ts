/**
 * The call's link inside joining details as typed ("https://zoom.us/j/1 passcode 4411", or "zoom.us/j/1" with no
 * scheme), for the link's address; the text itself is shown as it is. Null when there is none: a dial-in stays text.
 */
export function linkIn(details: string): string | null {
  const whole = details.trim();
  // A link typed on its own is kept exactly as it is: a trailing "!" or ")" can be part of its token.
  const found = /^https?:\/\/\S+$/i.test(whole) ? whole
    : /\bhttps?:\/\/[^\s<>"]+/i.exec(details)?.[0] ?? /(?:^|[\s(])((?:[\w-]+\.)+[a-z]{2,}\/[^\s<>"]*)/i.exec(details)?.[1];
  if (!found) return null;
  const schemed = /^https?:\/\//i.test(found) ? found : `https://${found}`;
  const url = found === whole ? schemed : schemed.replace(/[.,;:!?)\]]+$/, "");
  try {
    return new URL(url).protocol.startsWith("http") ? url : null;
  } catch {
    return null;
  }
}
