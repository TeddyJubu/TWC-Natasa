// The Zoom calendar's emails: what a member reads when the club answers her, and what the admins read. Her topic and
// her note stay out of the admins' mail (they read them in the admin), and nothing here says how often the Zooms are.
import { dayName, monthName } from "./zoom";

export type Mail = { subject: string; text: string };
type Zoom = { month: string; topic: string; date: string | null; time: string | null };

const body = (...lines: string[]) => [...lines, "", "The Women's Collective", ""].join("\n");
const hi = (first: string) => `Hi ${first},`;
const when = (z: Zoom) => dayName(z.date, z.time) ?? `${monthName(z.month)}. We'll settle the day with you.`;
const footer = (base: string) => `The Zoom calendar: ${base}/zoom`;

/** The club said yes. */
export const zoomConfirmedMail = (base: string, first: string, z: Zoom): Mail => ({
  subject: `You're hosting a Zoom in ${monthName(z.month)}`,
  text: body(
    hi(first), "", "You're confirmed to host one of our Zooms.", "", `Topic: ${z.topic}`, `When: ${when(z)}`, "",
    "Your name and your topic now show to members on the Zoom calendar. If you can't host after all, you can withdraw there.", "", footer(base),
  ),
});

/** The day of a Zoom she is hosting was set, moved or cleared. */
export const zoomDayMail = (base: string, first: string, z: Zoom): Mail => ({
  subject: z.date ? `The day of your Zoom: ${dayName(z.date, null)}` : `The day of your ${monthName(z.month)} Zoom is open again`,
  text: body(hi(first), "", z.date ? "Here is the day for the Zoom you're hosting." : "The day of the Zoom you're hosting isn't set any more.", "", `Topic: ${z.topic}`, `When: ${when(z)}`, "", footer(base)),
});

/** The club said no to her request. */
export const zoomDeclinedMail = (base: string, first: string, z: Zoom): Mail => ({
  subject: `About your request to host a Zoom in ${monthName(z.month)}`,
  text: body(
    hi(first), "", `Thank you for offering to host a Zoom in ${monthName(z.month)}. We can't take you up on it this time.`, "",
    `You can ask for another month. If you have a question, write to us: ${base}/contact`, "", footer(base),
  ),
});

/** The club took back a Zoom it had confirmed. */
export const zoomTakenBackMail = (base: string, first: string, z: Zoom): Mail => ({
  subject: `Your ${monthName(z.month)} Zoom won't go ahead`,
  text: body(
    hi(first), "", `The Zoom you were going to host in ${monthName(z.month)} won't go ahead as planned, and it's off the Zoom calendar.`, "",
    `If you have a question, write to us: ${base}/contact`, "", footer(base),
  ),
});

/** To the admins: a member asked to host. */
export const adminZoomMail = (base: string, member: string, month: string): Mail => ({
  subject: `Zoom host request: ${member}, ${monthName(month)}`,
  text: body(`${member} asked to host a Zoom in ${monthName(month)}.`, "", `Confirm or decline it in Zoom hosts: ${base}/admin/zoom`),
});

/** To the admins: a confirmed host withdrew, so the month has lost her. */
export const adminZoomWithdrawnMail = (base: string, member: string, z: Pick<Zoom, "month" | "date" | "time">): Mail => ({
  subject: `Zoom host withdrew: ${member}, ${monthName(z.month)}`,
  text: body(
    `${member} can't host her ${monthName(z.month)} Zoom after all${z.date ? ` (${dayName(z.date, z.time)})` : ""}. She is off the Zoom calendar.`, "",
    `If you added the event in Events, change or cancel it there: ${base}/admin/events`, "", `Zoom hosts: ${base}/admin/zoom`,
  ),
});
