// What New automation offers to start from: whole automations in plain words, each a draft an admin can read, change and
// switch on. Only true things about the site go in their emails (what a profile, the directory and the events page do),
// never a price, a date or a promise. Each is a graph without problems, but the one whose email is hers to write.
import { arrange } from "./edit";
import { parseGraph, type ConditionField, type Graph, type TriggerKind, type WaitUnit } from "./graph";
import type { IconName } from "@/app/layout/icons";

export type Recipe = { id: string; icon: IconName; name: string; about: string; graph: Graph };

const SIGN = "The Women’s Collective";
const email = (id: string, subject: string, ...paragraphs: string[]) =>
  ({ id, kind: "email", x: 0, y: 0, config: { subject, body: paragraphs.length ? [...paragraphs, SIGN].join("\n\n") : "" } });
const wait = (id: string, amount: number, unit: WaitUnit) => ({ id, kind: "wait", x: 0, y: 0, config: { amount, unit } });
const reply = (id: string, body: string) => ({ id, kind: "reply", x: 0, y: 0, config: { body } });
const ask = (id: string, field: ConditionField) => ({ id, kind: "condition", x: 0, y: 0, config: { field, value: "" } });
const start = (trigger: TriggerKind) => ({ id: "trigger", kind: "trigger", x: 0, y: 0, config: { trigger } });

/** A graph from its steps and its arrows ("trigger > welcome", "has-photo:no > photo"), laid out for the map. */
function make(nodes: unknown[], arrows: string[]): Graph {
  const edges = arrows.map((a) => {
    const [from = "", to] = a.split(" > ");
    const [id, port = "next"] = from.split(":");
    return { from: id, port, to };
  });
  const graph = parseGraph({ nodes, edges });
  if (!graph) throw new Error("A recipe’s graph can’t be read.");
  return arrange(graph);
}

const photo = () => email("photo", "Add a photo, so members know it’s you",
  "Hi {{first_name}},",
  "Your profile doesn’t have a photo yet, so other members see your initials. A face makes it easier to say hello.",
  "Any clear photo of you is fine. Open your account and click the round picture at the top.",
  "Add my photo: {{account_link}}");

export const RECIPES: readonly Recipe[] = [
  {
    id: "welcome", icon: "heart", name: "Welcome new members", about: "Says hello when you approve her, reminds her about a photo if she has none, then shows her the events.",
    graph: make([
      start("member.approved"),
      email("welcome", "Welcome, {{first_name}}",
        "Hi {{first_name}},",
        "Welcome to The Women’s Collective! We’re so glad you’re here.",
        "The best first step is your profile: add a photo and say a little about yourself.",
        "Open my profile: {{account_link}}"),
      wait("wait-photo", 3, "days"), ask("has-photo", "has_photo"), photo(), wait("wait-events", 4, "days"),
      email("events", "Come and meet the other members",
        "Hi {{first_name}},",
        "The easiest way to get to know people is to come along. Have a look at what’s coming up, and tell us you’re going.",
        "See what’s coming up: {{events_link}}"),
    ], ["trigger > welcome", "welcome > wait-photo", "wait-photo > has-photo", "has-photo:no > photo", "has-photo:yes > wait-events", "photo > wait-events", "wait-events > events"]),
  },
  {
    id: "photo", icon: "camera", name: "Ask for a photo", about: "For members you pick. Only the ones without a photo get the email.",
    graph: make([start("manual"), ask("has-photo", "has_photo"), photo()], ["trigger > has-photo", "has-photo:no > photo"]),
  },
  {
    id: "going", icon: "calendar", name: "Say “see you there”", about: "Writes to a member when she says she’s going to an event.",
    graph: make([
      start("event.going"),
      email("thanks", "See you there, {{first_name}}",
        "Hi {{first_name}},",
        "Thank you for saying you’re going. We’re looking forward to seeing you.",
        "Before the day, look through the directory and pick one person you’d like to say hello to.",
        "Browse the directory: {{directory_link}}"),
    ], ["trigger > thanks"]),
  },
  {
    id: "chosen", icon: "users", name: "Write to members I pick", about: "One email, written by you, to the members you add.",
    graph: make([start("manual"), email("email-1", "")], ["trigger > email-1"]),
  },
  {
    id: "reply", icon: "reply", name: "Reply to a new email", about: "Answers someone who writes to a club address, in their own conversation. You write the words.",
    graph: make([start("email.received"), reply("reply-1", "")], ["trigger > reply-1"]),
  },
  { id: "blank", icon: "plus", name: "Start from nothing", about: "An empty page. You add every step.", graph: make([start("member.approved")], []) },
];

/** What a new automation is called until she renames it: the recipe's name, numbered when one of `taken` has it already. */
export function nameFor(recipe: Recipe, taken: readonly string[] = []): string {
  const name = recipe.id === "blank" ? "New automation" : recipe.name;
  for (let n = 1; ; n++) {
    const called = n === 1 ? name : `${name} ${n}`;
    if (!taken.includes(called)) return called;
  }
}
