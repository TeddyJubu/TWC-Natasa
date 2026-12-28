// Eve's flyer write: a picture attached as an "Event flyer" becomes a DRAFT event with the flyer as its cover. Every
// fact comes from the reading the app kept (flyer.server.ts); `answers` holds only what the admin told Eve. Nothing is
// published and nobody is emailed from here, whatever the input says.
import { saveAdminEvent } from "@/features/cal/cal.server";
import { AccessError } from "@/server/guard";
import { isObject } from "@/server/validate";
import { card, newEventRows, type CardSpec, type EveCard } from "../cards.server";
import { write, type EveOperation } from "../define.server";
import { ANSWER_PATHS, planFlyerEvent, type FlyerPlan } from "@/features/eve/flyer.server";

/** One flyer is making one event right now: a second Confirm that lands while the save is under way is refused. */
const making = new Set<string>();

function flyerCard({ upload, event, notes }: FlyerPlan): EveCard {
  // The cover row is the flyer itself, drawn beside the rows: no second, smaller picture of it.
  const rows = newEventRows(event).filter((row) => row.label !== "Cover image");
  return card(null, [...rows, { label: "Cover image", after: "The flyer, as attached" }], {
    about: `Event: ${event.title}`,
    emails: "",
    notes,
    picture: { src: upload.preview, alt: `The event flyer you attached, ${upload.width} by ${upload.height} pixels` },
  });
}

const flyerCardSpec: CardSpec = {
  keys: ["upload", ...ANSWER_PATHS, "description", "category", "access", "access.kind", "access.memberPrice", "access.guestPrice", "access.atDoor", "access.online"],
  describe: async (c, i) => flyerCard(await planFlyerEvent(c, i)),
};

export const FLYER_OPS: Record<string, EveOperation> = {
  create_event_from_flyer: write("events", "Make a draft event from a flyer",
    `{ upload: the opaque id of an event-flyer picture you read with read_flyer, answers?: { title?, date?: "YYYY-MM-DD", start?: "HH:MM", end?: "HH:MM", place?, address?, online?: boolean, joinDetails? } (ONLY what the admin told you in this chat: an answer to a question the flyer left open, or a fact she wants changed; times on New York's clock; place or address "" means there is none; every other fact comes from the flyer's reading, kept by the app, so never retype it), description?: string (only made from the flyer's printed details), category?: string, access?: { kind: "members" | "guests" | "ticketed", memberPrice: string|null, guestPrice: string|null } (only when the admin said who it is for) } (always saved as a draft with the flyer as its cover: nobody sees it or is emailed until she publishes it; one flyer makes one event)`,
    async (c, i) => {
      const input = isObject(i) ? i : {};
      const plan = await planFlyerEvent(c, input);
      const id = plan.upload.id;
      if (making.has(id)) throw new AccessError("This flyer is already being made into an event.", 409);
      making.add(id);
      try {
        const saved = await saveAdminEvent(c, { event: plan.event });
        plan.upload.flyerEvent = { uid: saved.uid, title: saved.title };
        return saved;
      } finally {
        making.delete(id);
      }
    }, {
      card: flyerCardSpec,
      outcome: (_c, _i, result) => {
        const e = result as { uid: string; title: string };
        return { text: `Saved “${e.title}” as a draft: only admins see it until you publish it, and nobody was emailed. Check the address against the flyer and publish it at /admin/events/${e.uid}.`, ok: true };
      },
    }),
};
