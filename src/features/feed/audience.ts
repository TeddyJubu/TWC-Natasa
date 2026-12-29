// Who can see a post or an article: its writer's own choice (migration 0096; Natasa's request, 2026-12-23), shared by the
// server, which checks it (src/server/reach.ts), and the pages that offer it.
import { conName, type ConId } from "@/features/directory/constellations";

/** `area`: her constellation (an admin with none: every member). `members`: every member. `public`: anyone with the link. */
export const AUDIENCES = ["area", "members", "public"] as const;
export type Audience = (typeof AUDIENCES)[number];

/** Whether `next` lets in someone `was` kept out. */
export const widens = (was: Audience, next: Audience) => AUDIENCES.indexOf(next) > AUDIENCES.indexOf(was);

/** Where her own posts go (`postsTo`, src/server/reach.ts); undefined while the page hasn't been told. */
export type PostsTo = ConId | "everyone" | null | undefined;
/** `label` stands in a list and on the control; `to` ends "Post to …". */
export type AudienceChoice = { value: Audience; label: string; to: string; description: string };

/** What she may choose between. An admin with no constellation, whose "area" is every member already, has only the wider two. */
export function audienceChoices(to: PostsTo): AudienceChoice[] {
  const area = to && to !== "everyone" ? conName(to) : null;
  return [
    ...(to === "everyone" ? [] : [{ value: "area" as const, label: area ?? "Your constellation", to: area ?? "your constellation", description: "Members of your constellation only." }]),
    { value: "members", label: "All of TWC", to: "every member", description: "Every member, in all five constellations." },
    { value: "public", label: "Anyone with the link", to: "anyone with the link", description: "People outside the Collective too, without signing in. Made for sharing." },
  ];
}
/** The one that stands for `audience` among them: an admin's "area" with no constellation reads as all of TWC. */
export const audienceChoice = (to: PostsTo, audience: Audience): AudienceChoice => {
  const all = audienceChoices(to);
  return all.find((c) => c.value === audience) ?? all[0];
};

/** What a post says beside its date when it goes further than its writer's constellation. */
export const AUDIENCE_MARK: Partial<Record<Audience, string>> = { members: "All of TWC", public: "Public" };

/** What a member is told before her words go outside the club. */
export const PUBLIC_POST = "Anyone with the link can read this post, with your name and photos. Comments and likes stay with members.";
export const PUBLIC_ARTICLE = "Anyone with the link can read this article, with your name and its cover photo.";
