// The access rules, checked against the server functions' domain code: a port of the 113 Postgres RLS checks
// (formerly drizzle/test/rls.sql), same order and names. One shared database, so each check builds on the last.
// "Storage" checks read files through /media (serveMedia): 200 means visible, 404 means not.
import { mkdtempSync } from "node:fs";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import type { Ctx } from "./context.server";
import { mediaFile, serveMedia, writeMedia } from "./media";
import { directory, intros, memberPage, ownProfile, removeCover, removeLogo, removePortrait, saveProfile, uploadImage } from "@/features/members/members.server";
import { NAME_MAX } from "@/features/members/profile-name";
import { viewer } from "@/features/auth/viewer.server";
import { directoryPreview } from "@/features/directory/preview.server";
import { createPost, feed, reply } from "@/features/feed/feed.server";
import { bookHeadshot } from "@/features/events/events.server";
import {
  addAdminRsvp, adminBookings, adminBusinesses, adminEvent, adminEvents, adminEventTypes, adminRsvps, adminWaitlist, cancelAdminEvent, clearCalCache,
  listMemberEvents, memberEventRsvp, memberGatherings, memberPlans, memberRsvps, saveAdminEvent, saveEventType, setMemberRsvp, setMemberWaitlist,
} from "@/features/cal/cal.server";
import { submitApplication } from "@/features/applications/applications.server";
import { sampleApplication } from "@/features/applications/fixtures";
import { NOT_FROM_THE_FORM } from "@/features/applications/schema";
import { listNeighborhoods } from "@/features/neighborhoods/neighborhoods.server";
import { receiveMessage } from "@/features/contact/contact.server";
import {
  ALREADY_A_MEMBER, addLoggedAction, addNote, adminActions, adminApplications, adminCsv, adminImportedMembers, adminInbox, adminLoggedActions, adminMembers,
  adminNewsletterSubscribers, adminNotes, archiveMessage, deleteNote, createNeighborhood, editLoggedAction,
  removeLoggedAction, restoreLoggedAction, reviewApplication, setBookingStatus,
  setMemberNeighborhood, setMemberStatus,
} from "@/features/admin/admin.server";
import { removeMemberPhoto, setMemberPhoto } from "@/features/admin/member-photo.server";
import { adminReviews, markReviewDone, mintReviewLink, openReview, reviewLinkStates, revokeReviewLink, submitReview } from "@/features/member-links/member-links.server";
import { adminSpotlights, openSpotlight, submitSpotlight } from "@/features/member-links/spotlight.server";
import { adminFormResponses, deleteAdminForm, formResponsesCsv, openForm, saveAdminForm, setFormOpen, submitResponse } from "@/features/forms/forms.server";
import { saveForm } from "@/features/forms/store";
import { DEMO_FORMS } from "@/features/forms/fixtures";
import { adminFormsState, publicFormState, setMembershipFormOpen } from "@/features/forms-state/forms-state.server";
import { calendarFeedResponse, calendarFeedState, mintCalendarFeed, turnOffCalendarFeed } from "@/features/calendar-feed/calendar-feed.server";
import { adminFormCopy, publicFormCopy, saveFormCopy } from "@/features/form-copy/copy.server";
import { TINY } from "@/test/images";
import { introduce, introductionChoices } from "@/features/introductions/introductions.server";
import { bookCoffee } from "@/features/coffee/coffee.server";
import { myFollows, setFollow } from "@/features/follows/follows.server";
import { draftFor, helperState, youBothSummary } from "@/features/lexicon-ai/lexicon-ai.server";
import { adminHighlights, clearHighlight, pickHighlight } from "@/features/highlights/highlights.server";
import { adminZoomHosts, askToHost, decideZoomHost, myZooms, withdrawZoom, zoomCalendar } from "@/features/zoom/zoom.server";
import { myEntitlements } from "@/features/membership/membership.server";
import { marketTab, ownMarket, removeMarketItem, saveMarketItem } from "@/features/market/market.server";
import {
  acceptGuestInvite, adminGuestWaiver, bringGuestView, inviteGuest, openGuestInvite, setGuestWaiver, withdrawGuest,
} from "@/features/guest-invites/guest-invites.server";
import { lexiconDirectory, lexiconProfile, meToo, ownLexicon, saveLexicon, setMemberTier, tabVisibleTo } from "@/features/lexicon/lexicon.server";
import {
  liftArticleLimit, memberArticles, myArticles, publishArticle, readArticle, removeArticle, saveArticle, unpublishArticle,
} from "@/features/articles/articles.server";
import {
  adminRemoveGuestbookNote, decideGuestbookNote, deleteOwnGuestbookNote, guestbook, ownGuestbook, setGuestbookVisibility, writeGuestbookNote,
} from "@/features/guestbook/guestbook.server";
import {
  adminWeeks, answerWeekly, profileWeekly, removeWeeklyAnswer, removeWeeklyQuestion, setWeeklyQuestion, weeklyQuestion,
} from "@/features/weekly/weekly.server";
import { setWeeklyEmail, weeklyEmailSetting } from "@/features/weekly/weekly-email.server";
import { changeMail, connectGmail, disconnectGmail, mailOverview, openMail, replyMail, replyToInbox } from "@/features/mail/mail.server";
import { gmailAttachmentRequest } from "@/features/mail/routes.server";
import {
  automationOptions, automationRuns, createAutomation, deleteAutomation, duplicateAutomation, enrollMembers, getAutomation, listAutomations, memberChoices,
  saveAutomation, sendTestEmail, setAutomationStatus, stopRun,
} from "@/features/automations/automations.server";
import { GMAIL_ENV } from "@/test/fake-gmail";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [A, B, C, D, E, F, G] = ["a", "b", "c", "d", "e", "f", "10"].map(id);
const PNG = TINY.png;

let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const anon = () => as(null);
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const get = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const now = () => new Date().toISOString();
/** A superuser fixture write, like the old harness's inserts into auth.users (the triggers run). */
const addUser = (who: string, email: string, verified = true) =>
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, '', ?, ?, ?, ?)`, who, email, verified ? 1 : 0, now(), now());
const file = (who: string, name: string) => writeMedia("avatars", `${who}/${name}`, PNG);
const sees = (who: string | null, path: string) => serveMedia(db, as(who).actor, `/media/avatars/${path}`).status === 200;
const cat = (who: string) => get<{ n: number }>("select catalogue_number as n from profiles where id = ?", who).n;
const status = (who: string) => get<{ status: string }>("select status from profiles where id = ?", who).status;
const app = (email: string) => get<{ id: string; user_id: string | null; status: string; reviewed_at: string | null; reviewed_by: string | null }>(
  "select * from applications where email = ?", email);
const apply = (who: string | null, email: string, fullName: string, extra: Record<string, unknown> = {}) =>
  submitApplication(as(who), { ...sampleApplication(email, { fullName }), ...extra });
const throwsAccess = (fn: () => unknown) => expect(fn).toThrow(/sign in|only|can’t change/i);
const CAL_KEY = "CAL_API_KEY";
// The Cal functions are async; their guards run first, so a refusal never reaches the network.
const refusedBeforeCal = async (fn: () => unknown) => {
  const network = vi.fn(async () => Response.json({ status: "success", data: [] }));
  vi.stubGlobal("fetch", network);
  const saved = { key: process.env[CAL_KEY], url: process.env.CAL_API_URL };
  process.env[CAL_KEY] = "test-key"; // not vi.stubEnv: unstubbing would also drop this suite's DATA_DIR
  process.env.CAL_API_URL = "http://cal.invalid";
  clearCalCache();
  try {
    await expect((async () => fn())()).rejects.toThrow(/sign in|only|can’t change/i);
    expect(network).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    if (saved.key === undefined) delete process.env[CAL_KEY]; else process.env[CAL_KEY] = saved.key;
    if (saved.url === undefined) delete process.env.CAL_API_URL; else process.env.CAL_API_URL = saved.url;
    clearCalCache();
  }
};
/** The control: the guard lets this caller through, so the call reaches Cal. */
const reachesCal = async (fn: () => unknown) => {
  const network = vi.fn(async () => Response.json({ status: "success", data: [] }));
  vi.stubGlobal("fetch", network);
  const saved = { key: process.env[CAL_KEY], url: process.env.CAL_API_URL };
  process.env[CAL_KEY] = "test-key"; // not vi.stubEnv: unstubbing would also drop this suite's DATA_DIR
  process.env.CAL_API_URL = "http://cal.invalid";
  clearCalCache();
  try {
    await (async () => fn())();
    expect(network).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    if (saved.key === undefined) delete process.env[CAL_KEY]; else process.env[CAL_KEY] = saved.key;
    if (saved.url === undefined) delete process.env.CAL_API_URL; else process.env.CAL_API_URL = saved.url;
    clearCalCache();
  }
};
let allFiles: string[] = [];

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-policy-")));
  db = openDb(":memory:");
  // Fixtures: admin, approved member, pending member.
  addUser(A, "admin@x.test");
  addUser(B, "member@x.test");
  addUser(C, "pending@x.test");
  run("insert into user_roles (user_id, role) values (?, 'admin')", A);
  run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Bea' where id = ?", B);
  file(B, "avatar-1.png");
  file(C, "avatar-1.png");
  file(C, "logo-old.png");
  run("update profiles set business_logo_url = ? where id = ?", `${C}/logo-old.png`, C);
  allFiles = [`${B}/avatar-1.png`, `${C}/avatar-1.png`];
});
afterAll(() => vi.unstubAllEnvs());

describe("access rules (ported from the RLS checks)", () => {
  // ---------- Anonymous visitor ----------
  it("anon cannot read the directory", () => throwsAccess(() => directory(anon())));
  it("anon can read neighborhoods", () => expect(listNeighborhoods(anon())).toHaveLength(10));
  it("anon can submit an application", () => {
    apply(null, "new@x.test", "New Applicant");
    expect(app("new@x.test").user_id).toBeNull();
  });
  it("anon cannot link an application to a user: a key the form doesn't send is refused, and nothing is stored", () => {
    expect(() => apply(null, "x@x.test", "X", { user_id: B })).toThrow(NOT_FROM_THE_FORM);
    expect(app("x@x.test")).toBeUndefined();
  });
  it("anon sees no portraits", () => expect(allFiles.filter((f) => sees(null, f))).toEqual([]));

  // ---------- Pending member ----------
  it("has_role is not callable", async () => expect(await serverFunctionNames()).not.toContain("hasRole"));
  it("pending member sees an empty directory", () => expect(directory(as(C))).toEqual([]));
  it("pending member cannot read events", () => refusedBeforeCal(() => memberGatherings(as(C))));
  it("pending member cannot self-approve", () => {
    throwsAccess(() => saveProfile(as(C), { status: "approved" }));
    expect(status(C)).toBe("pending");
  });
  it("cannot point avatar at another member's file", () => {
    throwsAccess(() => saveProfile(as(C), { avatar_path: `${B}/avatar-1.png` }));
    expect(() => run("update profiles set avatar_path = ? where id = ?", `${B}/avatar-1.png`, C)).toThrow(/CHECK/);
  });
  it("pending member sees own portrait", () => expect(sees(C, `${C}/avatar-1.png`) && sees(C, `${C}/logo-old.png`)).toBe(true));
  it("pending member cannot see member portraits", () => expect(sees(C, `${B}/avatar-1.png`)).toBe(false));
  // T3: approval gates RSVPs and bookings, not just reading events.
  it("pending member cannot RSVP", () => refusedBeforeCal(() => setMemberRsvp(as(C), { eventId: "evt1", going: true })));
  it("pending member cannot read who she is going with", () => refusedBeforeCal(() => memberRsvps(as(C))));
  it("pending member cannot read her event plans", () => refusedBeforeCal(() => memberPlans(as(C))));
  it("pending member cannot book a headshot", () =>
    throwsAccess(() => bookHeadshot(as(C), { preferred_date: "2026-12-01", preferred_time: "Morning", notes: "" })));
  // T4: the old probing helper stays closed too.
  it("is_approved is not callable", async () => expect(await serverFunctionNames()).not.toContain("isApproved"));
  // T2: owners delete their own uploads; seeing a file never lets anyone delete it.
  it("fixture: admin sees the member's portrait", () => expect(sees(A, `${B}/avatar-1.png`)).toBe(true));
  it("cannot delete another member's portrait", () => {
    removeLogo(as(A)); // acts only on the caller's own card; nothing takes another member's file
    expect(existsSync(mediaFile("avatars", `${B}/avatar-1.png`)!)).toBe(true);
  });
  it("owner can delete her own portrait", () => {
    removeLogo(as(C));
    expect(existsSync(mediaFile("avatars", `${C}/logo-old.png`)!)).toBe(false);
  });
  it("avatars bucket is private, images only, 5 MB", () => {
    expect(() => uploadImage(as(C), "avatar", new TextEncoder().encode("GIF89a"))).toThrow(/JPG, PNG or WebP/);
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(PNG);
    expect(() => uploadImage(as(C), "avatar", big)).toThrow(/over 5 MB/);
    const res = serveMedia(db, as(C).actor, `/media/avatars/${C}/avatar-1.png`);
    expect([res.headers.get("Cache-Control"), res.headers.get("X-Content-Type-Options")]).toEqual(["private, max-age=3600", "nosniff"]);
  });

  // ---------- Approved member ----------
  it("member sees the directory", () => expect(directory(as(B))).toHaveLength(1));
  it("member reads events", () => reachesCal(() => memberGatherings(as(B))));
  it("member cannot self-confirm a booking", () => {
    bookHeadshot(as(B), { preferred_date: "2026-12-01", preferred_time: "Morning", notes: "", status: "confirmed" });
    expect(get<{ status: string }>("select status from headshot_bookings where user_id = ?", B).status).toBe("requested");
  });
  it("member sees visible member portraits", () => expect(sees(B, `${B}/avatar-1.png`)).toBe(true));
  it("member cannot see pending portraits", () => expect(sees(B, `${C}/avatar-1.png`)).toBe(false));
  it("member cannot read others' applications", () => throwsAccess(() => adminApplications(as(B))));
  // T7: card fields are checked in the database, not only in the form.
  it("website must be http(s)", () => expect(() => saveProfile(as(B), { website: "javascript:alert(1)" })).toThrow(/CHECK/));
  it("bio is capped at 400 characters", () => expect(() => saveProfile(as(B), { bio: "x".repeat(401) })).toThrow(/CHECK/));
  it("neighborhood must be a known one", () => expect(() => saveProfile(as(B), { neighborhood: "Atlantis" })).toThrow(/FOREIGN KEY/));
  it("her name can't be emptied or overrun, and is stored trimmed", () => {
    for (const full_name of ["", "   ", 5]) expect(() => saveProfile(as(B), { full_name })).toThrow("Please add your name.");
    expect(() => saveProfile(as(B), { full_name: "x".repeat(NAME_MAX + 1) })).toThrow(/under 120 characters/);
    expect(saveProfile(as(B), { full_name: "  Bea Ortiz " }).full_name).toBe("Bea Ortiz");
    expect(saveProfile(as(B), { full_name: "🌸".repeat(NAME_MAX) }).full_name).toBe("🌸".repeat(NAME_MAX));
    saveProfile(as(B), { full_name: "Bea" });
  });
  it("card colour is one of the palette", () => {
    expect(saveProfile(as(B), { card_color: "rose" }).card_color).toBe("rose");
    expect(() => saveProfile(as(B), { card_color: "red; drop table" as never })).toThrow();
    expect(() => db.prepare("update profiles set card_color = 'neon' where id = ?").run(B)).toThrow(/CHECK/);
  });

  // A second member hides herself: her earlier portraits disappear for other members.
  it("fixture: hidden member is approved", () => {
    addUser(E, "hidden@x.test");
    run("update profiles set status = 'approved', directory_visible = 0 where id = ?", E);
    file(E, "avatar-old.png");
    allFiles.push(`${E}/avatar-old.png`);
    expect(status(E)).toBe("approved");
  });
  it("hidden member's old portraits are hidden", () => expect(sees(B, `${E}/avatar-old.png`)).toBe(false));

  // ---------- Members-only directory (owner decision, 2026-11-24; was 0002's public profiles) ----------
  // F: approved + listed, with the old public switch on. G: pending with the switch on. The switch no longer
  // publishes anything: no member's card, page or portrait reaches anyone who isn't an approved member or admin.
  it("fixture: public member is approved", () => {
    addUser(F, "public@x.test");
    addUser(G, "pendingpublic@x.test");
    run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Pia' where id = ?", F);
    file(F, "avatar-1.png");
    run("update profiles set avatar_path = ? where id = ?", `${F}/avatar-1.png`, F);
    file(G, "avatar-1.png");
    allFiles.push(`${F}/avatar-1.png`, `${G}/avatar-1.png`);
    expect(status(F)).toBe("approved");
  });
  it("member can still store the old public switch", () => expect(saveProfile(as(F), { public_profile: true }).public_profile).toBe(true));
  it("pending member can set the switch", () =>
    expect(saveProfile(as(G), { directory_visible: true, public_profile: true }).public_profile).toBe(true));
  it("signed out, no request returns a member profile", () => {
    throwsAccess(() => directory(anon()));
    throwsAccess(() => intros(anon(), null));
    expect(memberPage(anon(), cat(F))).toBeNull();
    expect(memberPage(anon(), cat(B))).toBeNull();
    expect(serveMedia(db, null, `/media/public/${cat(F)}/avatar`).status).toBe(404);
    expect(serveMedia(db, null, `/media/avatars/${F}/avatar-1.png`).status).toBe(404);
  });
  it("pending and declined accounts get no directory and no member page", () => {
    expect(directory(as(G))).toEqual([]);
    expect(memberPage(as(G), cat(F))).toBeNull();
    const before = get<{ status: string }>("select status from profiles where id = ?", G).status;
    db.prepare("update profiles set status = 'declined' where id = ?").run(G);
    try {
      expect(viewer(as(G))).toEqual({ signedIn: true, member: false, admin: false, declined: true });
      expect(directory(as(G))).toEqual([]);
      expect(memberPage(as(G), cat(F))).toBeNull();
      expect(memberPage(as(G), cat(B))).toBeNull();
    } finally {
      db.prepare("update profiles set status = ? where id = ?").run(before, G);
    }
    expect(viewer(as(G)).declined).toBe(false);
    expect(viewer(anon()).declined).toBe(false);
  });
  // Member pages (/members/:slug, by catalogue number): listed members, for insiders only.
  it("members and admins read a listed member's page, keyed by catalogue number", () => {
    expect(memberPage(as(F), cat(B))?.member.name).toBe("Bea");
    expect(memberPage(as(A), cat(B))?.member.name).toBe("Bea");
    const page = memberPage(as(B), cat(F));
    expect(page?.member.name).toBe("Pia");
    expect(page?.member.id).toBe(`catalogue-${cat(F)}`);
  });
  it("nobody gets a page for an unlisted member", () => {
    expect(memberPage(as(B), cat(E))).toBeNull();
    expect(memberPage(as(A), cat(E))).toBeNull();
  });
  it("member page neighbors follow the same rule", () => {
    expect(memberPage(as(A), cat(F))?.neighbors.map((m) => m.name)).toEqual(["Bea"]);
  });
  it("anon sees no portrait at all", () => expect(allFiles.filter((f) => sees(null, f))).toEqual([]));
  it("hiding from the directory hides her portrait from members", () => {
    saveProfile(as(F), { directory_visible: false });
    expect(sees(B, `${F}/avatar-1.png`)).toBe(false);
  });
  it("switching the old public switch off changes nothing for members", () => {
    saveProfile(as(F), { directory_visible: true, public_profile: false });
    expect(allFiles.filter((f) => sees(null, f))).toEqual([]);
  });
  it("member still sees a listed portrait", () => expect(sees(B, `${F}/avatar-1.png`)).toBe(true));
  it("pending member cannot see a listed portrait", () => expect(sees(G, `${F}/avatar-1.png`)).toBe(false));
  it("admin still sees a pending applicant's portrait", () => expect(sees(A, `${G}/avatar-1.png`)).toBe(true));

  // ---------- The visitors' /directory page (owner's ask, 2026-12-21; migration 0086): only a member's own yes ----------
  // F is approved and listed (the old public switch off again); G is pending. A yes shows her name and her current
  // portrait, nothing else, to anyone; it is never inferred from the directory switch or the old public one, and it
  // goes the moment she says no, is unlisted or stops being approved.
  const yes = (who: string) => get<{ n: number }>("select directory_public as n from profiles where id = ?", who).n;
  it("is off for every account, whatever her other switches say, and the page names no one", () => {
    expect(get<{ n: number }>("select count(*) as n from profiles where directory_public = 1").n).toBe(0);
    expect(get<{ n: number }>("select count(*) as n from profiles where directory_visible = 1").n).toBeGreaterThan(1);
    expect(directoryPreview(anon()).members).toEqual([]);
    expect(directoryPreview(as(B)).members).toEqual([]);
  });
  it("is hers alone to give: not signed out, not pending, not unlisted, and only as a switch", () => {
    throwsAccess(() => saveProfile(anon(), { directory_public: true }));
    expect(() => saveProfile(as(G), { directory_public: true })).toThrow(/welcomed in/);
    expect(() => saveProfile(as(F), { directory_public: "yes" })).toThrow();
    saveProfile(as(F), { directory_visible: false });
    expect(() => saveProfile(as(F), { directory_public: true })).toThrow(/member directory first/);
    expect(() => saveProfile(as(F), { directory_visible: false, directory_public: true })).toThrow(/member directory first/);
    saveProfile(as(F), { directory_visible: true });
    expect([yes(F), yes(G)]).toEqual([0, 0]);
  });
  it("shows her name and exactly her current portrait to a visitor, and nothing else of her folder", () => {
    file(F, "cover-1.png");
    run("update profiles set cover_path = ? where id = ?", `${F}/cover-1.png`, F);
    expect(sees(null, `${F}/avatar-1.png`)).toBe(false);
    expect(saveProfile(as(F), { directory_public: true }).directory_public).toBe(true);
    expect(sees(null, `${F}/avatar-1.png`)).toBe(true);
    expect(sees(null, `${F}/cover-1.png`)).toBe(false);
    expect(sees(null, `${G}/avatar-1.png`)).toBe(false);
    expect(sees(null, `${E}/avatar-old.png`)).toBe(false);
    expect(directoryPreview(anon()).members).toEqual([{ name: "Pia", photo: `/media/avatars/${F}/avatar-1.png` }]);
    expect(directoryPreview(as(B)).members).toEqual([{ name: "Pia", photo: `/media/avatars/${F}/avatar-1.png` }]);
    // What leaves is a name and a picture: no id, address, neighborhood or page.
    expect(JSON.stringify(directoryPreview(anon()))).not.toMatch(/Astoria|@x\.test|catalogue|"id"|members\/\d/);
  });
  it("is private to the one browser and revalidated every time, so her no is not kept anywhere", () => {
    const res = serveMedia(db, null, `/media/avatars/${F}/avatar-1.png`);
    expect(res.headers.get("cache-control")).toBe("private, no-cache");
    void res.body?.cancel();
  });
  it("goes the moment she says no", () => {
    expect(saveProfile(as(F), { directory_public: false }).directory_public).toBe(false);
    expect(sees(null, `${F}/avatar-1.png`)).toBe(false);
    expect(sees(B, `${F}/avatar-1.png`)).toBe(true); // her listing is still hers to keep
    expect(directoryPreview(anon()).members).toEqual([]);
  });
  it("goes with her listing, and a listing again doesn't bring it back", () => {
    saveProfile(as(F), { directory_public: true });
    expect(saveProfile(as(F), { directory_visible: false }).directory_public).toBe(false);
    expect([sees(null, `${F}/avatar-1.png`), directoryPreview(anon()).members]).toEqual([false, []]);
    expect(saveProfile(as(F), { directory_visible: true }).directory_public).toBe(false);
    expect(directoryPreview(anon()).members).toEqual([]);
    // An unlisting by any other hand (an admin's, a script) takes it too: the database says so, not only this function.
    saveProfile(as(F), { directory_public: true });
    run("update profiles set directory_visible = 0 where id = ?", F);
    expect(yes(F)).toBe(0);
    run("update profiles set directory_visible = 1 where id = ?", F);
  });
  it("goes when approval does, and an approval again doesn't bring it back", () => {
    saveProfile(as(F), { directory_public: true });
    run("update profiles set status = 'declined' where id = ?", F);
    expect([yes(F), sees(null, `${F}/avatar-1.png`), directoryPreview(anon()).members]).toEqual([0, false, []]);
    run("update profiles set status = 'approved' where id = ?", F);
    expect([yes(F), sees(null, `${F}/avatar-1.png`), directoryPreview(anon()).members]).toEqual([0, false, []]);
  });
  it("is deleted with her account", () => {
    const H = id("11");
    addUser(H, "leaving@x.test");
    run("update profiles set status = 'approved', directory_visible = 1, directory_public = 1, full_name = 'Leah', catalogue_number = 9001 where id = ?", H);
    expect(directoryPreview(anon()).members.map((m) => m.name)).toEqual(["Leah"]);
    run(`delete from "user" where id = ?`, H);
    expect(directoryPreview(anon()).members).toEqual([]);
    expect(get<{ n: number }>("select count(*) as n from profiles where id = ?", H).n).toBe(0);
  });

  // Applicant signs up with the anonymous application's email: linked only after confirmation.
  it("unconfirmed sign-up does not claim the application", () => {
    addUser(D, "NEW@x.test", false);
    expect(app("new@x.test").user_id).toBeNull();
  });
  it("confirmed sign-up claims the application", () => {
    run(`update "user" set emailVerified = 1 where id = ?`, D);
    expect(app("new@x.test").user_id).toBe(D);
  });

  // Admin approves the application → profile approved with catalogue number.
  it("approving the application approves the profile", () => {
    reviewApplication(as(A), { id: app("new@x.test").id, status: "approved" });
    expect(status(D)).toBe("approved");
  });
  it("approval assigns a catalogue number", () =>
    expect(get<{ n: number | null }>("select catalogue_number as n from profiles where id = ?", D).n).not.toBeNull());
  it("review is timestamped", () => expect(app("new@x.test").reviewed_at).not.toBeNull());
  it("admin can confirm bookings", () => {
    const booking = get<{ id: string }>("select id from headshot_bookings where user_id = ?", B).id;
    setBookingStatus(as(A), { id: booking, status: "confirmed" });
    expect(get<{ status: string }>("select status from headshot_bookings where id = ?", booking).status).toBe("confirmed");
  });
  it("admin can add a neighborhood", () => {
    createNeighborhood(as(A), { slug: "woodside", name: "Woodside", color: "#3a7d44", sort_order: 8 });
    expect(listNeighborhoods(anon()).map((n) => n.name)).toContain("Woodside");
  });
  // T6: a member changing a confirmed booking sends it back to "requested".
  it("member changing a confirmed booking resets it to requested", () => {
    expect(bookHeadshot(as(B), { preferred_date: "2026-12-01", preferred_time: "Evening", notes: "" }).status).toBe("requested");
    // An old RSVP row, kept in the database, still goes with her login below.
    run("insert into event_rsvps (user_id, event_id) values (?, ?)", B, get<{ id: string }>("select id from events order by starts_at limit 1").id);
  });
  it("an approved member can RSVP (the control for the pending check)", () => reachesCal(() => setMemberRsvp(as(B), { eventId: "evt1", going: true })));

  // Deleting a login removes the member everywhere.
  it("deleted user leaves the directory", () => {
    run(`delete from "user" where id = ?`, B);
    expect(get("select 1 from profiles where id = ?", B)).toBeUndefined();
  });
  it("deleted user's roles, RSVPs and booking go too", () =>
    expect([
      get("select 1 from user_roles where user_id = ?", B),
      get("select 1 from event_rsvps where user_id = ?", B),
      get("select 1 from headshot_bookings where user_id = ?", B),
    ]).toEqual([undefined, undefined, undefined]));

  // ---------- Admin review (0003) ----------
  // 11: approved before she signs up, confirms later. 12: approved, signs up already confirmed.
  // 13: still pending when she confirms. 14: approved member, 15: pending member (join checks).
  it("unconfirmed sign-up stays pending despite an approved application", () => {
    apply(null, "later@x.test", "Later Applicant");
    apply(null, "instant@x.test", "Instant Applicant");
    apply(null, "waiting@x.test", "Waiting Applicant");
    for (const email of ["later@x.test", "instant@x.test"]) reviewApplication(as(A), { id: app(email).id, status: "approved" });
    addUser(id("11"), "later@x.test", false);
    expect([status(id("11")), app("later@x.test").user_id]).toEqual(["pending", null]);
  });
  it("confirming links an approved application and approves the profile", () => {
    run(`update "user" set emailVerified = 1 where id = ?`, id("11"));
    expect(status(id("11"))).toBe("approved");
  });
  it("approval on confirmation assigns catalogue number and member_since", () =>
    expect(get<{ ok: number }>("select catalogue_number is not null and member_since is not null as ok from profiles where id = ?", id("11")).ok).toBe(1));
  it("already-confirmed sign-up with an approved application is approved", () => {
    addUser(id("12"), "Instant@x.test");
    expect(status(id("12"))).toBe("approved");
  });
  it("already-confirmed sign-up gets a catalogue number", () =>
    expect(get<{ n: number | null }>("select catalogue_number as n from profiles where id = ?", id("12")).n).not.toBeNull());
  it("a pending application links on confirmation", () => {
    addUser(id("13"), "waiting@x.test");
    expect(app("waiting@x.test").user_id).toBe(id("13"));
  });
  it("a linked pending application leaves the profile pending", () => expect(status(id("13"))).toBe("pending"));
  it("approval records the reviewing admin", () => expect(app("later@x.test").reviewed_by).toBe(A));
  it("admin cannot rewrite reviewed_by on its own", () => {
    // She is a member by now, so reviewApplication refuses to approve again and nothing lands that way.
    expect(() => reviewApplication(as(A), { id: app("later@x.test").id, status: "approved", reviewed_by: C })).toThrow(ALREADY_A_MEMBER);
    expect(app("later@x.test").reviewed_by).toBe(A);
    // On a decision that goes through, the reviewer is still the admin who made it.
    apply(null, "forged-by@x.test", "Forged By");
    reviewApplication(as(A), { id: app("forged-by@x.test").id, status: "declined", reviewed_by: C });
    expect(app("forged-by@x.test")).toMatchObject({ status: "declined", reviewed_by: A });
  });
  it("anon cannot pre-fill reviewed_by", () => {
    expect(() => apply(null, "forged@x.test", "Forged", { reviewed_by: A, status: "approved", reviewed_at: now() })).toThrow(NOT_FROM_THE_FORM);
    expect(app("forged@x.test")).toBeUndefined();
  });

  // Admin data joins profiles to applications; only admins get rows back.
  it("admin joins a profile to its application email", () => {
    addUser(id("14"), "approvedpeer@x.test");
    addUser(id("15"), "pendingpeer@x.test");
    run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria' where id = ?", id("14"));
    run("update profiles set directory_visible = 1, neighborhood = 'Astoria' where id = ?", id("11"));
    expect(adminMembers(as(A)).find((m) => m.id === id("11"))?.email).toBe("later@x.test");
  });
  it("fixture: approved member sees the listed applicant's card", () =>
    expect(directory(as(id("14"))).map((m) => m.id)).toContain(id("11")));
  it("approved member cannot join to an applicant's email", () => {
    expect(JSON.stringify(directory(as(id("14"))))).not.toContain("later@x.test");
    throwsAccess(() => adminMembers(as(id("14"))));
  });
  it("pending member cannot read an applicant's application", () => throwsAccess(() => adminApplications(as(id("15")))));
  it("pending member cannot join to an applicant's email", () => throwsAccess(() => adminMembers(as(id("15")))));
  it("only an admin can read imported members' emails", () => {
    throwsAccess(() => adminImportedMembers(as(id("14"))));
    throwsAccess(() => adminImportedMembers(as(id("15"))));
  });

  // Review fixes. 16: a second admin who reviews and then deletes her login. 17: declined before sign-up.
  it("fixture: second admin recorded as reviewer", () => {
    addUser(id("16"), "reviewer@x.test");
    run("insert into user_roles (user_id, role) values (?, 'admin')", id("16"));
    apply(null, "reviewed@x.test", "Reviewed Applicant");
    apply(null, "forgedreview@x.test", "Forged Review");
    apply(null, "declined@x.test", "Declined Applicant");
    reviewApplication(as(id("16")), { id: app("reviewed@x.test").id, status: "approved" });
    expect(app("reviewed@x.test").reviewed_by).toBe(id("16"));
  });
  it("deleting a reviewer's login nulls reviewed_by", () => {
    run(`delete from "user" where id = ?`, id("16"));
    expect(app("reviewed@x.test").reviewed_by).toBeNull();
  });
  it("admin cannot rewrite reviewed_at on its own", () => {
    const before = app("later@x.test").reviewed_at;
    expect(() => reviewApplication(as(A), { id: app("later@x.test").id, status: "approved", reviewed_at: "2000-01-01T00:00:00.000Z" })).toThrow(ALREADY_A_MEMBER);
    expect(app("later@x.test").reviewed_at).toBe(before);
    // On a decision that goes through, the time is the database's, never the caller's.
    apply(null, "forged-at@x.test", "Forged At");
    reviewApplication(as(A), { id: app("forged-at@x.test").id, status: "declined", reviewed_at: "2000-01-01T00:00:00.000Z" });
    expect(app("forged-at@x.test").reviewed_at).toMatch(/^20[2-9]\d-/);
  });
  it("a status change records the admin, not a forged reviewed_by", () => {
    reviewApplication(as(A), { id: app("forgedreview@x.test").id, status: "declined", reviewed_by: C });
    expect(app("forgedreview@x.test").reviewed_by).toBe(A);
  });
  it("authenticated insert cannot pre-fill reviewed_by", () => {
    reviewApplication(as(A), { id: app("declined@x.test").id, status: "declined" });
    expect(() => apply(id("15"), "pendingpeer@x.test", "Pending Peer", { user_id: A, reviewed_by: A })).toThrow(NOT_FROM_THE_FORM);
    apply(id("15"), "pendingpeer@x.test", "Pending Peer");
    expect(app("pendingpeer@x.test")).toMatchObject({ user_id: id("15"), reviewed_by: null });
  });
  it("an application declined before sign-up declines the profile on confirmation", () => {
    addUser(id("17"), "declined@x.test");
    expect(status(id("17"))).toBe("declined");
  });
  it("applications are indexed by lower(email)", () =>
    expect(get<{ sql: string }>("select sql from sqlite_master where type = 'index' and tbl_name = 'applications' and sql is not null").sql).toMatch(/lower\(email\)/));

  // ---------- Cleanup (0004) ----------
  // 20: signs up with no neighborhood. 21, 22: two applications each, reviewed on the profile.
  // 23: two applications, one reviewed directly. 24: no application. 25: non-admin and no-JWT changes.
  it("profiles.neighborhood is nullable with no default", () =>
    expect(get("select \"notnull\" as nn, dflt_value as d from pragma_table_info('profiles') where name = 'neighborhood'")).toEqual({ nn: 0, d: null }));
  it("a new sign-up has no neighborhood", () => {
    addUser(id("20"), "nohood@x.test");
    expect(get<{ n: string | null }>("select neighborhood as n from profiles where id = ?", id("20")).n).toBeNull();
  });
  it("member saves a known neighborhood", () => expect(saveProfile(as(id("20")), { neighborhood: "Astoria" }).neighborhood).toBe("Astoria"));
  it("member clears her neighborhood", () => expect(saveProfile(as(id("20")), { neighborhood: null }).neighborhood).toBeNull());
  it("an unknown neighborhood still fails the foreign key", () =>
    expect(() => saveProfile(as(id("20")), { neighborhood: "Atlantis" })).toThrow(/FOREIGN KEY/));

  it("admin approving a profile approves her newest application, recording the admin", () => {
    for (const n of ["21", "22", "23", "24", "25"]) addUser(id(n), `u${n}@x.test`);
    const ins = "insert into applications (email, full_name, user_id, created_at) values (?, ?, ?, ?)";
    const daysAgo = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
    for (const n of ["21", "22", "23"]) {
      run(ins, `old-${n}@x.test`, `Old ${n}`, id(n), daysAgo(2));
      run(ins, `new-${n}@x.test`, `New ${n}`, id(n), daysAgo(1));
    }
    run(ins, "only-25@x.test", "Only 25", id("25"), daysAgo(1));
    setMemberStatus(as(A), { id: id("21"), status: "approved" });
    expect(app("new-21@x.test")).toMatchObject({ status: "approved", reviewed_by: A });
    expect(app("new-21@x.test").reviewed_at).not.toBeNull();
  });
  it("admin approving a profile leaves her older application alone", () =>
    expect(app("old-21@x.test")).toMatchObject({ status: "pending", reviewed_at: null, reviewed_by: null }));
  it("the directly approved profile is approved with a catalogue number", () =>
    expect(get<{ ok: number }>("select status = 'approved' and catalogue_number is not null as ok from profiles where id = ?", id("21")).ok).toBe(1));
  it("admin declining a profile declines her newest application, recording the admin", () => {
    setMemberStatus(as(A), { id: id("22"), status: "declined" });
    expect(app("new-22@x.test")).toMatchObject({ status: "declined", reviewed_by: A });
  });
  it("admin declining a profile leaves her older application alone", () =>
    expect(app("old-22@x.test")).toMatchObject({ status: "pending", reviewed_at: null }));
  // Undo-decline restores the newest application too (CRM-069); older ones stay alone.
  it("admin undoing a decline puts her newest application back to pending", () => {
    setMemberStatus(as(A), { id: id("22"), status: "pending" });
    expect(app("new-22@x.test")).toMatchObject({ status: "pending", reviewed_by: A });
    expect(app("old-22@x.test")).toMatchObject({ status: "pending", reviewed_at: null });
  });
  it("admin approving an older application approves the profile", () => {
    reviewApplication(as(A), { id: app("old-23@x.test").id, status: "approved" });
    expect(status(id("23"))).toBe("approved");
  });
  it("admin approving one application leaves the user's other application alone", () =>
    expect(app("new-23@x.test")).toMatchObject({ status: "pending", reviewed_at: null }));
  // Her profile is already approved, so approving her other application must not rewrite the profile.
  it("approving an application leaves an already-approved profile untouched", () => {
    run("update profiles set updated_at = '2001-01-01T00:00:00.000Z' where id = ?", id("23"));
    // From 0027 the approval is refused outright (it would send a member a second welcome), so nothing moves at all.
    expect(() => reviewApplication(as(A), { id: app("new-23@x.test").id, status: "approved" })).toThrow(ALREADY_A_MEMBER);
    expect(get<{ u: string }>("select updated_at as u from profiles where id = ?", id("23")).u).toBe("2001-01-01T00:00:00.000Z");
    expect(app("new-23@x.test")).toMatchObject({ status: "pending", reviewed_at: null });
  });
  it("admin approves a profile that has no application", () => {
    expect(setMemberStatus(as(A), { id: id("24"), status: "approved" })).toBeNull();
    expect(get<{ ok: number }>("select status = 'approved' and catalogue_number is not null as ok from profiles where id = ?", id("24")).ok).toBe(1);
  });
  it("a member's own status change touches neither her profile nor her application", () => {
    throwsAccess(() => saveProfile(as(id("25")), { status: "approved" }));
    throwsAccess(() => setMemberStatus(as(id("25")), { id: id("25"), status: "approved" }));
    expect([status(id("25")), app("only-25@x.test").status, app("only-25@x.test").reviewed_at]).toEqual(["pending", "pending", null]);
  });
  it("fixture: a no-JWT write changes the profile status", () => {
    run("update profiles set status = 'approved' where id = ?", id("25"));
    expect(status(id("25"))).toBe("approved");
  });
  it("a no-JWT status change leaves the application alone", () =>
    expect(app("only-25@x.test")).toMatchObject({ status: "pending", reviewed_at: null, reviewed_by: null }));

  // ---------- 0005: business logos ----------
  // Logos live in the member's own avatars folder (`<id>/logo-<ts>.<ext>`), so the portrait rules apply unchanged.
  const [L30, L31, L32] = ["30", "31", "32"].map(id);
  it("profiles.business_logo_url is nullable text", () => {
    for (const [who, email] of [[L30, "logo-a@x.test"], [L31, "logo-b@x.test"], [L32, "logo-hidden@x.test"]]) addUser(who, email);
    run(`update profiles set status = 'approved', neighborhood = 'Astoria', directory_visible = (id <> ?) where id in (?, ?, ?)`, L32, L30, L31, L32);
    file(L31, "logo-1.png");
    file(L32, "logo-1.png");
    run("update profiles set business_logo_url = ? where id = ?", `${L31}/logo-1.png`, L31);
    run("update profiles set business_logo_url = ? where id = ?", `${L32}/logo-1.png`, L32);
    expect(get("select \"notnull\" as nn, type from pragma_table_info('profiles') where name = 'business_logo_url'")).toEqual({ nn: 0, type: "TEXT" });
  });
  let ownLogo = "";
  it("a member takes off her own portrait only, whoever put it there, and an admin's photo tools are no member's", () => {
    setMemberPhoto(as(A), { member: L30 }, PNG);
    const portrait = () => get<{ p: string | null }>("select avatar_path as p from profiles where id = ?", L30).p;
    const path = portrait()!;
    throwsAccess(() => removePortrait(anon()));
    removePortrait(as(L31));
    throwsAccess(() => setMemberPhoto(as(L31), { member: L30 }, PNG));
    throwsAccess(() => removeMemberPhoto(as(L31), { member: L30, confirm: true }));
    expect(portrait()).toBe(path);
    removePortrait(as(L30));
    expect([portrait(), existsSync(mediaFile("avatars", path)!)]).toEqual([null, false]);
  });
  it("member can upload a logo to her own folder", () => {
    ownLogo = uploadImage(as(L30), "logo", PNG).business_logo_url!;
    expect(existsSync(mediaFile("avatars", ownLogo)!)).toBe(true);
  });
  it("cannot upload a logo into another member's folder", () => {
    expect(ownLogo.startsWith(`${L30}/logo-`)).toBe(true); // the folder is always the caller's own
    expect(mediaFile("avatars", `${L31}/../${L30}/x.png`)).toBeNull();
  });
  it("owner can set her own logo", () => expect(get<{ u: string }>("select business_logo_url as u from profiles where id = ?", L30).u).toBe(ownLogo));
  it("cannot point her logo at another member's file", () => {
    throwsAccess(() => saveProfile(as(L30), { business_logo_url: `${L31}/logo-1.png` }));
    expect(() => run("update profiles set business_logo_url = ? where id = ?", `${L31}/logo-1.png`, L30)).toThrow(/CHECK/);
  });
  it("another member cannot change her logo; the directory returns it", () => {
    throwsAccess(() => saveProfile(as(L30), { id: L31, business_logo_url: null }));
    expect(directory(as(L30)).find((m) => m.id === L31)?.logo).toBe(`/media/avatars/${L31}/logo-1.png`);
  });
  it("members can read a listed member's logo", () => expect(sees(L30, `${L31}/logo-1.png`)).toBe(true));
  it("members cannot read a hidden member's logo", () => expect(sees(L30, `${L32}/logo-1.png`)).toBe(false));
  it("a hidden member still reads her own logo", () => expect(sees(L32, `${L32}/logo-1.png`)).toBe(true));
  it("owner can remove her logo", () => expect(removeLogo(as(L32)).business_logo_url).toBeNull());
  it("anon reads no logos of non-public members", () =>
    expect([`${L30}/${ownLogo.split("/")[1]}`, `${L31}/logo-1.png`, `${L32}/logo-1.png`].filter((f) => sees(null, f))).toEqual([]));

  // ---------- 0082: the cover image of her page, in the same folder under the same rules ----------
  it("a member puts up and takes off her own cover image, read by whoever may see her portrait", () => {
    throwsAccess(() => uploadImage(anon(), "cover", PNG));
    const [listed, hidden] = [L31, L32].map((who) => uploadImage(as(who), "cover", PNG).cover_path!);
    expect(listed.startsWith(`${L31}/cover-`) && hidden.startsWith(`${L32}/cover-`)).toBe(true);
    expect([sees(L30, listed), sees(L30, hidden), sees(L32, hidden), sees(null, listed)]).toEqual([true, false, true, false]);
    throwsAccess(() => saveProfile(as(L30), { cover_path: listed })); // never a field of the form
    throwsAccess(() => removeCover(anon()));
    removeCover(as(L30));
    expect(get<{ p: string | null }>("select cover_path as p from profiles where id = ?", L31).p).toBe(listed);
    expect(removeCover(as(L31)).cover_path).toBeNull();
    expect(existsSync(mediaFile("avatars", listed)!)).toBe(false);
  });

  it("intros show only other approved, listed members, and only to members", () => {
    expect(intros(as(id("15")), null)).toEqual([]);
    expect(intros(as(L30), null).map((m) => m.id)).not.toContain(L30);
  });

  // ---------- Gatherings and appointments live in Cal: every admin call is refused before it reaches the network ----------
  const calAdminCalls: [string, (c: ReturnType<typeof as>) => unknown][] = [
    ["list businesses", (c) => adminBusinesses(c)],
    ["list events", (c) => adminEvents(c, {})],
    ["read an event", (c) => adminEvent(c, { uid: "evt1" })],
    ["save an event", (c) => saveAdminEvent(c, { event: { title: "Hijacked" } })],
    ["cancel an event", (c) => cancelAdminEvent(c, { uid: "evt1" })],
    ["read RSVPs", (c) => adminRsvps(c, { uid: "evt1" })],
    ["add an RSVP", (c) => addAdminRsvp(c, { uid: "evt1", rsvp: { name: "X", email: "x@x.test", status: "GOING" } })],
    ["read a waitlist", (c) => adminWaitlist(c, { uid: "evt1" })],
    ["list bookings", (c) => adminBookings(c, {})],
    ["list appointment types", (c) => adminEventTypes(c, {})],
    ["save an appointment type", (c) => saveEventType(c, { eventType: { title: "X", lengthInMinutes: 30 } })],
  ];
  describe.each([["anon", null], ["pending member", C], ["approved member", F]])("%s and Cal's admin functions", (_who, who) => {
    it.each(calAdminCalls)("cannot %s", (_what, call) => refusedBeforeCal(() => call(as(who))));
  });
  it("only members and admins read the members' calendar", async () => {
    await refusedBeforeCal(() => listMemberEvents(anon(), {}));
    await refusedBeforeCal(() => listMemberEvents(as(C), {}));
    await reachesCal(() => listMemberEvents(as(F), {}));
    await reachesCal(() => listMemberEvents(as(A), {}));
  });
  it("only members and admins mint, read or turn off a members' calendar link, and a link opens only while she is one", async () => {
    for (const who of [anon(), as(C)]) {
      throwsAccess(() => calendarFeedState(who));
      throwsAccess(() => mintCalendarFeed(who));
      throwsAccess(() => turnOffCalendarFeed(who));
    }
    for (const who of [F, A]) {
      const { url } = mintCalendarFeed(as(who));
      const file = url.slice(url.lastIndexOf("/") + 1);
      expect(calendarFeedState(as(who)).on).toBe(true);
      // A fake Cal: the owner's link reaches it and gets the feed; once turned off it is a 404 before Cal is asked.
      await reachesCal(async () => expect((await calendarFeedResponse(db, file)).status).toBe(200));
      turnOffCalendarFeed(as(who));
      const network = vi.fn();
      vi.stubGlobal("fetch", network);
      try {
        expect((await calendarFeedResponse(db, file)).status).toBe(404);
        expect(network).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });
  it("anon cannot read the members' gatherings or RSVP as a member", async () => {
    await refusedBeforeCal(() => memberGatherings(anon()));
    await refusedBeforeCal(() => memberRsvps(anon()));
    await refusedBeforeCal(() => memberPlans(anon()));
    await refusedBeforeCal(() => setMemberRsvp(anon(), { eventId: "evt1", going: true }));
    await refusedBeforeCal(() => setMemberRsvp(anon(), { eventId: "evt1", status: "MAYBE" }));
    await refusedBeforeCal(() => memberEventRsvp(anon(), { eventId: "evt1" }));
    await refusedBeforeCal(() => setMemberWaitlist(anon(), { eventId: "evt1", on: true }));
  });
  it("a pending member cannot read or change her event answer or waitlist place", async () => {
    await refusedBeforeCal(() => memberEventRsvp(as(C), { eventId: "evt1" }));
    await refusedBeforeCal(() => setMemberRsvp(as(C), { eventId: "evt1", status: "GOING" }));
    await refusedBeforeCal(() => setMemberWaitlist(as(C), { eventId: "evt1", on: true }));
  });
  it("admin reaches Cal (the control for the refusals above)", () => reachesCal(() => adminEvents(as(A), {})));
  // ---------- Inbox (0002): anyone writes through the two forms; only admins read or archive ----------
  const inboxed = (email: string) => get<{ status: string } | undefined>("select status from inbox_messages where email = ?", email);
  it("anon can send a contact message and a partnership inquiry", () => {
    receiveMessage(anon(), "contact", { name: "Vi", email: "vi@x.test", topic: "Press", message: "Hi", consent: true });
    receiveMessage(anon(), "partnership", { name: "Jo", email: "jo@x.test", business: "Jo’s Bakery", interest: "Event sponsorship", message: "Hi", consent: true });
    expect([inboxed("vi@x.test")?.status, inboxed("jo@x.test")?.status]).toEqual(["new", "new"]);
  });
  it("a sender cannot set a message's status or kind", () => {
    receiveMessage(anon(), "contact", { name: "Sly", email: "sly@x.test", topic: "Press", message: "Hi", consent: true, status: "archived", kind: "partnership" });
    expect(get<{ status: string; kind: string }>("select status, kind from inbox_messages where email = 'sly@x.test'")).toEqual({ status: "new", kind: "contact" });
  });
  it.each([["anon", null], ["pending member", C], ["approved member", B]])("%s cannot read or archive the inbox", (_who, who) => {
    const msg = get<{ id: string }>("select id from inbox_messages where email = 'vi@x.test'").id;
    throwsAccess(() => adminInbox(as(who)));
    throwsAccess(() => archiveMessage(as(who), { id: msg }));
    expect(inboxed("vi@x.test")?.status).toBe("new");
  });
  it("admin reads every message newest first, and archives one out of Needs attention", () => {
    expect(adminInbox(as(A)).map((m) => m.email)).toEqual(["sly@x.test", "jo@x.test", "vi@x.test"]);
    archiveMessage(as(A), { id: adminInbox(as(A)).find((m) => m.email === "vi@x.test")!.id });
    expect(inboxed("vi@x.test")?.status).toBe("archived");
    const inbox = adminInbox(as(A));
    expect(inbox.map((m) => m.email)).toEqual(["sly@x.test", "jo@x.test", "vi@x.test"]);
    expect(inbox.filter((m) => m.status === "new").map((m) => m.email)).toEqual(["sly@x.test", "jo@x.test"]);
    expect(inbox.find((m) => m.email === "vi@x.test")?.status).toBe("archived");
  });
  it("admin archive refuses a malformed id", () => expect(() => archiveMessage(as(A), { id: 42 })).toThrow(/Invalid message/));
});

// ---------- Member review links (migration 0003) ----------
describe("member review links", () => {
  const M = id("ml1");
  beforeAll(() => {
    addUser(M, "linked@x.test");
    run("update profiles set status = 'approved' where id = ?", M);
  });
  it("only admins mint, list, revoke and read reviews", () => {
    for (const who of [null, M, C]) {
      throwsAccess(() => mintReviewLink(as(who), { member_id: M }));
      throwsAccess(() => revokeReviewLink(as(who), { member_id: M }));
      throwsAccess(() => reviewLinkStates(as(who)));
      throwsAccess(() => adminReviews(as(who)));
      throwsAccess(() => markReviewDone(as(who), { id: "x" }));
      throwsAccess(() => mintReviewLink(as(who), { member_id: M, purpose: "spotlight" }));
      throwsAccess(() => revokeReviewLink(as(who), { member_id: M, purpose: "spotlight" }));
      throwsAccess(() => reviewLinkStates(as(who), { purpose: "spotlight" }));
      throwsAccess(() => adminSpotlights(as(who)));
    }
  });
  it("a Spotlight link opens only the Spotlight form, once, and never approves anyone", () => {
    const token = new URL(mintReviewLink(as(A), { member_id: M, purpose: "spotlight" }).url).searchParams.get("t")!;
    expect(openReview(anon(), { token })).toBeNull();
    expect(openSpotlight(anon(), { token })).not.toBeNull();
    const story = { q_what_inspired_you_to_start: "a", q_what_are_you_currently_focused_on: "b", q_what_are_you_most_proud_of: "c", q_one_fact_others_should_know: "d" };
    submitSpotlight(anon(), { token, full_name: "Mo", ...story, status: "approved", member_id: C });
    expect(openSpotlight(anon(), { token })).toBeNull();
    expect(adminSpotlights(as(A)).find((s) => s.full_name === "Mo")).toMatchObject({ member_id: M, imported: false });
    expect(status(C)).toBe("pending");
  });
  it("a link opens only its member's form, once, and never approves anyone", () => {
    expect(() => mintReviewLink(as(A), { member_id: C })).toThrow(/approved members/);
    const token = new URL(mintReviewLink(as(A), { member_id: M }).url).searchParams.get("t")!;
    expect(openReview(anon(), { token })!.values.email).toBe("linked@x.test");
    submitReview(anon(), { token, full_name: "Mo", email: "linked@x.test", membership: "keep" });
    expect(openReview(anon(), { token })).toBeNull();
    expect(status(M)).toBe("approved");
    expect(status(C)).toBe("pending");
  });
});

// ---------- Join / review open-close (migration 0010): anyone reads; only admins toggle ----------
describe("membership form switches", () => {
  it("anon reads open state; only admins close", () => {
    expect(publicFormState(anon(), { kind: "application" }).open).toBe(true);
    throwsAccess(() => adminFormsState(anon()));
    throwsAccess(() => setMembershipFormOpen(as(B), { kind: "application", open: false }));
    setMembershipFormOpen(as(A), { kind: "application", open: false, message: "Closed by admin." });
    expect(publicFormState(anon(), { kind: "application" }).closed).toBe("Closed by admin.");
    expect(() => submitApplication(anon(), sampleApplication("closed@x.test"))).toThrow(/Closed by admin/);
    // The words alone leave the switch as it is stored.
    setMembershipFormOpen(as(A), { kind: "application", message: "Back in May." });
    expect(publicFormState(anon(), { kind: "application" }).closed).toBe("Back in May.");
    setMembershipFormOpen(as(A), { kind: "application", open: true });
  });
});

// ---------- Built-in form wording (migration 0011): anyone reads; only admins write ----------
describe("built-in form wording", () => {
  it("anon reads the wording; only admins read it as the editor or change it", () => {
    expect(publicFormCopy(anon(), { form: "contact" })).toEqual({});
    throwsAccess(() => adminFormCopy(anon(), { form: "contact" }));
    throwsAccess(() => adminFormCopy(as(B), { form: "contact" }));
    throwsAccess(() => saveFormCopy(anon(), { form: "contact", values: { "Send message": "x" } }));
    throwsAccess(() => saveFormCopy(as(B), { form: "contact", values: { "Send message": "x" } }));
    saveFormCopy(as(A), { form: "contact", values: { "Send message": "Send it" } });
    expect(publicFormCopy(anon(), { form: "contact" })).toEqual({ "Send message": "Send it" });
    saveFormCopy(as(A), { form: "contact", values: { "Send message": "" } });
  });
});

// ---------- Custom forms (migration 0005): anyone answers an open form; only admins read the answers ----------
describe("custom forms", () => {
  beforeAll(() => {
    for (const form of DEMO_FORMS) saveForm(db, form);
  });
  it("anon reads an open form and answers it; nobody answers a closed one", () => {
    expect(openForm(anon(), { slug: "salon-rsvp" })!.questions.length).toBeGreaterThan(0);
    submitResponse(anon(), "salon-rsvp", { answers: { name: "Vi", email: "vi-form@x.test", coming: "yes" } });
    expect(() => submitResponse(as(A), "old-survey", { answers: { feedback: "Hi" } })).toThrow(/closed/);
  });
  it("an answer cannot pick its form, version or stored email", () => {
    submitResponse(anon(), "salon-rsvp", { answers: { name: "Sly", email: "sly-form@x.test", coming: "no" }, form_id: "demo0002", form_version: 9, email: "x@x.test" });
    expect(get("select form_id, form_version, email from custom_form_responses where email = 'sly-form@x.test'"))
      .toEqual({ form_id: "demo0001", form_version: 1, email: "sly-form@x.test" });
  });
  it.each([["anon", null], ["pending member", C], ["approved member", B]])("%s cannot read form answers, open/close, edit, delete or download CSV", (_who, who) => {
    throwsAccess(() => adminFormResponses(as(who)));
    throwsAccess(() => setFormOpen(as(who), { id: "demo0001", open: false }));
    throwsAccess(() => saveAdminForm(as(who), { name: "X", slug: "x-form", questions: [{ key: "a", type: "short", label: "A" }] }));
    throwsAccess(() => formResponsesCsv(as(who), { id: "demo0001" }));
    throwsAccess(() => deleteAdminForm(as(who), { id: "demo0001" }));
  });
  it("admin reads every answer, may close a form, edit it and download its CSV", () => {
    expect(adminFormResponses(as(A)).find((f) => f.slug === "salon-rsvp")!.total).toBe(2);
    setFormOpen(as(A), { id: "demo0001", open: false, message: "Closed by admin." });
    expect(openForm(anon(), { slug: "salon-rsvp" })!.closed).toBe("Closed by admin.");
    setFormOpen(as(A), { id: "demo0001", open: true });
    expect(formResponsesCsv(as(A), { id: "demo0001" }).csv).toContain("Received (UTC)");
    const { id } = saveAdminForm(as(A), {
      name: "Policy form", slug: "policy-form", open: true,
      questions: [{ key: "note", type: "paragraph", label: "Note", required: true }],
    });
    expect(openForm(anon(), { slug: "policy-form" })!.questions).toHaveLength(1);
    expect(id).toMatch(/^[a-z0-9]{8}$/);
  });
});

// Admin notes (0006), CSV export and neighborhood correction: admins only; a member or visitor can neither read, add,
// delete, download nor set anyone's neighborhood (not even her own through this door).
describe("admin notes, CSV export and neighborhood correction", () => {
  it("are admin-only", () => {
    const note = addNote(as(A), { memberId: A, body: "Met at the salon" });
    for (const who of [anon(), as(B), as(C)]) {
      throwsAccess(() => adminNotes(who));
      throwsAccess(() => addNote(who, { memberId: B, body: "x" }));
      throwsAccess(() => deleteNote(who, { id: note }));
      throwsAccess(() => adminCsv(who, { kind: "members" }));
      throwsAccess(() => setMemberNeighborhood(who, { id: B, neighborhood: "Astoria" }));
      throwsAccess(() => adminActions(who));
    }
    expect(adminActions(as(A)).some((a) => a.action === "note_added" && a.member_id === A)).toBe(true);
    expect(adminNotes(as(A)).map((n) => n.id)).toContain(note);
    deleteNote(as(A), { id: note });
    expect(adminNotes(as(A)).map((n) => n.id)).not.toContain(note);
  });
});

describe("logged actions and newsletter subscribers", () => {
  it("are admin-only", () => {
    const action = addLoggedAction(as(A), { memberId: A, kind: "call", actionDate: "2026-11-09", note: "Check-in" });
    for (const who of [anon(), as(B), as(C)]) {
      throwsAccess(() => adminLoggedActions(who));
      throwsAccess(() => addLoggedAction(who, { memberId: B, kind: "call", actionDate: "2026-11-09" }));
      throwsAccess(() => editLoggedAction(who, { id: action, kind: "meeting", actionDate: "2026-11-10" }));
      throwsAccess(() => removeLoggedAction(who, { id: action }));
      throwsAccess(() => restoreLoggedAction(who, { id: action }));
      throwsAccess(() => adminNewsletterSubscribers(who));
    }
    expect(adminLoggedActions(as(A)).some((a) => a.id === action)).toBe(true);
    removeLoggedAction(as(A), { id: action });
    restoreLoggedAction(as(A), { id: action });
    expect(adminNewsletterSubscribers(as(A))).toEqual(expect.any(Array));
  });
});

// The Lexicon (0042): cards and profiles only for approved members and admins, listed members only; her own answers
// hers alone; tier, founding and ambassador admin-only (ruling 6) and logged in audit_log.
describe("lexicon", () => {
  const [M, P] = [id("1e1"), id("1e2")];
  const slugOf = (who: string) => `m-${cat(who)}`;
  beforeAll(() => {
    addUser(M, "lexicon-member@x.test");
    addUser(P, "lexicon-pending@x.test");
    run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Lexi' where id = ?", M);
  });
  it("anon and a pending member read no card, profile, Me too or tab", () => {
    saveLexicon(as(M), { answers: { book: { kind: "title", title: "Middlemarch" } }, cardPrompts: ["book"] });
    expect(() => lexiconDirectory(anon())).toThrow(/sign in/i);
    expect(lexiconDirectory(as(P))).toEqual([]);
    for (const who of [null, P]) {
      expect(lexiconProfile(as(who), slugOf(M))).toBeNull();
      expect(tabVisibleTo(db, as(who).actor, M, "favorites")).toBe(false);
    }
    expect(meToo(as(P), { slug: slugOf(M), prompt: "book" })).toEqual([]);
  });
  it("an approved member and an admin read listed members' cards and profiles", () => {
    for (const who of [A, M]) {
      expect(lexiconDirectory(as(who)).map((c) => c.name)).toContain("Lexi");
      expect(lexiconProfile(as(who), slugOf(M))!.card.back.answers.map((a) => a.text)).toEqual(["Middlemarch"]);
    }
  });
  it("her answers are hers: nobody reads or writes another's through her own functions", () => {
    throwsAccess(() => ownLexicon(anon()));
    throwsAccess(() => saveLexicon(anon(), { currently: "x" }));
    saveLexicon(as(P), { answers: { book: { kind: "title", title: "Pending's book" } } });
    expect(ownLexicon(as(M)).answers.book).toEqual({ kind: "title", title: "Middlemarch" });
  });
  it("tier, founding and ambassador: refused to members, set by an admin with an audit_log row", () => {
    run("update profiles set founding = 0 where id = ?", M); // the badge of 2026 (0085) would follow today's date
    for (const key of ["tier", "founding", "ambassador"]) throwsAccess(() => saveLexicon(as(M), { [key]: true }));
    for (const who of [anon(), as(M), as(P)]) throwsAccess(() => setMemberTier(who, { id: M, tier: "business", founding: true }));
    expect(get("select tier, founding, ambassador from profiles where id = ?", M)).toEqual({ tier: "member", founding: 0, ambassador: 0 });
    setMemberTier(as(A), { id: M, founding: true });
    expect(get("select tier, founding from profiles where id = ?", M)).toEqual({ tier: "member", founding: 1 });
    expect(get<{ n: number }>("select count(*) as n from audit_log where kind = 'member.tier' and subject_id = ?", M).n).toBe(1);
    setMemberTier(as(A), { id: M, founding: false });
  });
});

describe("articles", () => {
  const [W, Q, R] = [id("a71"), id("a72"), id("a73")];
  let article = { id: "", slug: "" };
  beforeAll(() => {
    // These expect the "everyone" switch off, whatever the environment says.
    vi.stubEnv("LEXICON_EVERYONE", "");
    addUser(W, "writer@x.test");
    addUser(Q, "writer-pending@x.test");
    addUser(R, "reader@x.test");
    run("update profiles set status = 'approved', neighborhood = 'Astoria' where id = ?", R);
    run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Wren' where id = ?", W);
    article = saveArticle(as(W), { title: "On bread", body: "Words of hers." });
  });
  it("anon and a pending account write, publish and list nothing, and read no draft or words", () => {
    for (const who of [anon(), as(Q)]) {
      throwsAccess(() => saveArticle(who, { title: "x", body: "y" }));
      throwsAccess(() => myArticles(who));
      throwsAccess(() => publishArticle(who, { id: article.id }));
      throwsAccess(() => unpublishArticle(who, { id: article.id }));
      expect(readArticle(who, article.slug)).toBeNull();
    }
    publishArticle(as(W), { id: article.id });
    for (const who of [anon(), as(Q)]) {
      expect(readArticle(who, article.slug)).toEqual({ signIn: true });
      expect(memberArticles(who, { slug: `wren-${cat(W)}` })).toEqual([]);
    }
  });
  it("a member reads another's published article and tab but changes none of it; only an admin removes or lifts", () => {
    expect(readArticle(as(R), article.slug)).toMatchObject({ article: { body: "Words of hers.", mine: false, admin: false } });
    expect(memberArticles(as(R), { slug: `wren-${cat(W)}` }).map((a) => a.title)).toEqual(["On bread"]);
    expect(() => saveArticle(as(R), { id: article.id, title: "Mine", body: "x" })).toThrow(/isn’t there/);
    expect(() => unpublishArticle(as(R), { id: article.id })).toThrow(/isn’t there/);
    for (const who of [anon(), as(Q), as(R), as(W)]) {
      throwsAccess(() => removeArticle(who, { id: article.id }));
      throwsAccess(() => liftArticleLimit(who, { memberId: W }));
    }
    expect(liftArticleLimit(as(A), { memberId: W }).limit).toBeNull();
    removeArticle(as(A), { id: article.id });
    expect(readArticle(as(W), article.slug)).toBeNull();
  });
});

// The Guestbook (0047): members leave notes on listed members' pages; nobody but the two of them sees one until she
// approves it; she decides on her own notes only; the writer deletes her own; an admin removes any (audit_log).
describe("guestbook", () => {
  const [O, W, X, Q] = [id("9b1"), id("9b2"), id("9b3"), id("9b4")];
  const slugOf = (who: string) => `m-${cat(who)}`;
  const noteOf = () => get<{ id: number; status: string }>("select id, status from guestbook_notes where owner_id = ? and writer_id = ?", O, W);
  const notFound = (fn: () => unknown) => expect(fn).toThrow(/couldn’t find/);
  beforeAll(() => {
    addUser(O, "guestbook-owner@x.test");
    addUser(W, "guestbook-writer@x.test");
    addUser(X, "guestbook-other@x.test");
    addUser(Q, "guestbook-pending@x.test");
    for (const [who, name] of [[O, "Olive"], [W, "Wren"], [X, "Xena"]]) {
      run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = ? where id = ?", name, who);
    }
  });
  it("anon and a pending member read no Guestbook, write nothing and have none of their own", () => {
    for (const who of [null, Q]) expect(guestbook(as(who), slugOf(O))).toBeNull();
    for (const who of [anon(), as(Q)]) throwsAccess(() => ownGuestbook(who));
    throwsAccess(() => decideGuestbookNote(as(Q), { id: 1, decision: "approve" }));
    throwsAccess(() => setGuestbookVisibility(as(Q), { visibility: "hidden" }));
    for (const who of [anon(), as(Q)]) throwsAccess(() => writeGuestbookNote(who, { slug: slugOf(O), body: "Hi" }));
    for (const fn of [deleteOwnGuestbookNote, decideGuestbookNote, setGuestbookVisibility, adminRemoveGuestbookNote]) throwsAccess(() => fn(anon(), { id: 1, decision: "approve", visibility: "members" }));
  });
  it("a member's note is seen by her and the page's owner only, until the owner approves it", () => {
    writeGuestbookNote(as(W), { slug: slugOf(O), body: "Olive found me a venue in a day." });
    expect(noteOf().status).toBe("pending");
    expect(guestbook(as(W), slugOf(O))).toMatchObject({ notes: [], mine: { body: "Olive found me a venue in a day.", shown: false }, canWrite: false });
    for (const who of [X, A]) expect(guestbook(as(who), slugOf(O))!.notes).toEqual([]);
    expect(ownGuestbook(as(O)).pending.map((n) => n.body)).toEqual(["Olive found me a venue in a day."]);
    expect(ownGuestbook(as(X)).pending).toEqual([]);
    expect(() => writeGuestbookNote(as(W), { slug: slugOf(O), body: "Again" })).toThrow(/already/);
  });
  it("only the page's owner decides on a note; declining an approved one takes it off her page", () => {
    for (const who of [W, X]) notFound(() => decideGuestbookNote(as(who), { id: noteOf().id, decision: "approve" }));
    throwsAccess(() => decideGuestbookNote(as(A), { id: noteOf().id, decision: "approve" }));
    decideGuestbookNote(as(O), { id: noteOf().id, decision: "approve" });
    for (const who of [X, A]) expect(guestbook(as(who), slugOf(O))!.notes.map((n) => n.writer.name)).toEqual(["Wren"]);
    expect(guestbook(as(W), slugOf(O))!.mine!.shown).toBe(true);
    decideGuestbookNote(as(O), { id: noteOf().id, decision: "decline" });
    expect(guestbook(as(X), slugOf(O))!.notes).toEqual([]);
    decideGuestbookNote(as(O), { id: noteOf().id, decision: "approve" });
  });
  it("her Guestbook tab's visibility: hidden is hers alone, admins included; only she sets it", () => {
    for (const who of [W, X]) setGuestbookVisibility(as(who), { visibility: "members" });
    setGuestbookVisibility(as(O), { visibility: "hidden" });
    for (const who of [W, X, A]) expect(guestbook(as(who), slugOf(O))).toBeNull();
    notFound(() => writeGuestbookNote(as(X), { slug: slugOf(O), body: "Hello" }));
    expect(guestbook(as(O), slugOf(O))!.notes).toHaveLength(1);
    setGuestbookVisibility(as(O), { visibility: "members" });
    expect(get("select guestbook_visibility as v from profiles where id = ?", W)).toEqual({ v: "members" });
  });
  it("Guestbook is for paid tiers: nothing on a guest-tier page, and a guest-tier member writes none", () => {
    run("update profiles set tier = 'guest' where id = ?", O);
    expect(guestbook(as(X), slugOf(O))).toBeNull();
    notFound(() => writeGuestbookNote(as(X), { slug: slugOf(O), body: "Hello" }));
    run("update profiles set tier = 'member' where id = ?", O);
    run("update profiles set tier = 'guest' where id = ?", X);
    expect(() => writeGuestbookNote(as(X), { slug: slugOf(O), body: "Hello" })).toThrow(/paid membership/);
    run("update profiles set tier = 'member' where id = ?", X);
  });
  it("nobody writes on her own page, and a note is plain text of at most 280 characters", () => {
    expect(() => writeGuestbookNote(as(O), { slug: slugOf(O), body: "Me" })).toThrow(/own page/);
    expect(() => writeGuestbookNote(as(X), { slug: slugOf(O), body: "x".repeat(281) })).toThrow(/280/);
    expect(() => writeGuestbookNote(as(X), { slug: slugOf(O), body: "bad\u0007bell" })).toThrow(/Invalid note/);
    expect(() => writeGuestbookNote(as(X), { slug: slugOf(O), body: "Hi", status: "approved" })).toThrow(/Invalid note/);
  });
  it("the writer deletes her own note; nobody else deletes it through that function", () => {
    writeGuestbookNote(as(X), { slug: slugOf(O), body: "<b>Thank you</b>" });
    const mine = get<{ id: number; body: string }>("select id, body from guestbook_notes where writer_id = ?", X);
    expect(mine.body).toBe("<b>Thank you</b>");
    for (const who of [O, W, A]) notFound(() => deleteOwnGuestbookNote(as(who), { id: mine.id }));
    deleteOwnGuestbookNote(as(X), { id: mine.id });
    expect(get("select count(*) as n from guestbook_notes where writer_id = ?", X)).toEqual({ n: 0 });
  });
  it("an admin removes any note, with an audit_log row; nobody else can", () => {
    for (const who of [O, W, X]) throwsAccess(() => adminRemoveGuestbookNote(as(who), { id: noteOf().id }));
    const note = noteOf().id;
    adminRemoveGuestbookNote(as(A), { id: note });
    expect(get("select count(*) as n from guestbook_notes where id = ?", note)).toEqual({ n: 0 });
    expect(get("select actor_id, subject_id from audit_log where kind = 'guestbook.remove'")).toEqual({ actor_id: A, subject_id: String(note) });
  });
});

// The weekly question (0045, SYE-55): admins set it; approved members and admins answer and read; a pending account
// and a signed-out caller do neither, and read no profile's answers.
describe("weekly question", () => {
  const [M, P] = [id("1f1"), id("1f2")];
  beforeAll(() => {
    addUser(M, "weekly-member@x.test");
    addUser(P, "weekly-pending@x.test");
    run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Wren' where id = ?", M);
  });
  // A fixed Wednesday, so every call here is in the same week however near Monday midnight the suite runs.
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-09T15:00:00Z")); });
  afterAll(() => vi.useRealTimers());
  const week = "2026-12-07";
  it("only an admin sets, lists or removes a question or an answer", () => {
    for (const who of [anon(), as(M), as(P)]) {
      throwsAccess(() => setWeeklyQuestion(who, { week, question: "Best bagel?" }));
      throwsAccess(() => adminWeeks(who));
      throwsAccess(() => removeWeeklyQuestion(who, { week, confirm: true }));
      throwsAccess(() => removeWeeklyAnswer(who, { week, slug: `m-${cat(M)}`, confirm: true }));
    }
    setWeeklyQuestion(as(A), { week, question: "Best bagel?" });
  });
  it("an approved member answers and reads; a pending account and anon neither", () => {
    expect(answerWeekly(as(M), { answer: "Sesame", revision: weeklyQuestion(as(M))!.revision })!.mine).toBe("Sesame");
    for (const who of [anon(), as(P)]) {
      throwsAccess(() => weeklyQuestion(who));
      throwsAccess(() => answerWeekly(who, { answer: "x" }));
      expect(profileWeekly(who, `m-${cat(M)}`)).toEqual([]);
    }
    expect(weeklyQuestion(as(A))!.answers.map((a) => a.answer)).toEqual(["Sesame"]);
    removeWeeklyQuestion(as(A), { week, confirm: true });
  });
  // The Monday email (0051): each member reads and switches only her own; a pending account and anon neither.
  it("a member reads and switches her own Monday email; a pending account and anon neither", () => {
    for (const who of [anon(), as(P)]) {
      throwsAccess(() => weeklyEmailSetting(who));
      throwsAccess(() => setWeeklyEmail(who, { on: false }));
    }
    expect(setWeeklyEmail(as(M), { on: false }).on).toBe(false);
    expect(weeklyEmailSetting(as(A)).on).toBe(true);
    expect(setWeeklyEmail(as(M), { on: true }).on).toBe(true);
  });
});

// "Introduce me" (0046): only approved members and admins introduce, only listed members are introduced.
describe("introductions", () => {
  const [X, Y, Z] = [id("2e1"), id("2e2"), id("2e3")];
  beforeAll(() => {
    for (const [who, mail] of [[X, "intro-x@x.test"], [Y, "intro-y@x.test"], [Z, "intro-z@x.test"]] as const) {
      addUser(who, mail);
      run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Intro' where id = ?", who);
    }
  });
  it("refuses anon and a pending member before anything is stored or sent", () => {
    const before = get<{ n: number }>("select count(*) as n from outbox").n;
    for (const who of [anon(), as(C)]) throwsAccess(() => introduce(who, { a: cat(Y), b: cat(Z) }));
    expect(get<{ n: number }>("select count(*) as n from referrals").n).toBe(0);
    expect(get<{ n: number }>("select count(*) as n from outbox").n).toBe(before);
  });
  it("lets an approved member introduce two listed members", () => {
    expect(introduce(as(X), { a: cat(Y), b: cat(Z) })).toEqual({ sent: true });
    expect(get<{ n: number }>("select count(*) as n from referrals where introducer_id = ?", X).n).toBe(1);
  });
});

// Book a coffee (SYE-84): approved members whose tier has it ask a listed member; nobody else stores or sends anything.
describe("book a coffee", () => {
  const [X, Y] = [id("c0f1"), id("c0f2")];
  beforeAll(() => {
    for (const [who, mail] of [[X, "coffee-x@x.test"], [Y, "coffee-y@x.test"]] as const) {
      addUser(who, mail);
      run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Coffee' where id = ?", who);
    }
  });
  it("refuses anon and a pending member before anything is stored or sent", () => {
    const before = get<{ n: number }>("select count(*) as n from outbox").n;
    for (const who of [anon(), as(C)]) throwsAccess(() => bookCoffee(who, { member: cat(Y) }));
    expect(get<{ n: number }>("select count(*) as n from coffee_requests").n).toBe(0);
    expect(get<{ n: number }>("select count(*) as n from outbox").n).toBe(before);
  });
  it("lets an approved member ask a listed member", () => {
    expect(bookCoffee(as(X), { member: cat(Y) })).toEqual({ sent: true });
    expect(get<{ n: number }>("select count(*) as n from coffee_requests where requester_id = ?", X).n).toBe(1);
  });
});

// Following (owner's decision, 2026-12-21; migration 0086): approved members whose plan reads the directory follow a listed
// member of their own constellation; nobody else stores a thing, and the list is read by the member who made it alone.
describe("following", () => {
  const [X, Y, Z] = [id("f011"), id("f012"), id("f013")];
  beforeAll(() => {
    for (const [who, mail, hood] of [[X, "follow-x@x.test", "Astoria"], [Y, "follow-y@x.test", "Astoria"], [Z, "follow-z@x.test", "Greenpoint"]] as const) {
      addUser(who, mail);
      run("update profiles set status = 'approved', directory_visible = 1, neighborhood = ?, full_name = 'Follow' where id = ?", hood, who);
    }
  });
  it("refuses anon, a pending member and an admin with no membership before anything is stored", () => {
    for (const who of [anon(), as(C), as(A)]) throwsAccess(() => setFollow(who, { member: cat(Y), on: true }));
    throwsAccess(() => myFollows(anon()));
    expect(get<{ n: number }>("select count(*) as n from follows").n).toBe(0);
  });
  it("lets an approved member follow a listed member of her constellation, and nobody else reads who", () => {
    expect(setFollow(as(X), { member: cat(Y), on: true })).toEqual({ following: true });
    expect(myFollows(as(X))).toEqual([cat(Y)]);
    for (const who of [Y, Z, A]) expect(myFollows(as(who))).toEqual([]);
    expect(() => setFollow(as(X), { member: cat(Z), on: true })).toThrow(/your own constellation/); // she reads her page, never her posts
    expect(get<{ n: number }>("select count(*) as n from follows").n).toBe(1);
  });
});

// The Lexicon's AI parts (SYE-94): signed in for the helper's state, a member with the feature for a draft, a member for
// "You both"; refused before any model is looked up (lexicon-ai.test.ts covers them switched on).
describe("lexicon AI", () => {
  it("refuses anon everywhere, and a pending account a draft or a summary", async () => {
    await expect(helperState(anon())).rejects.toThrow(/sign in/i);
    for (const who of [anon(), as(C)]) {
      await expect(draftFor(who, { prompt: "what_i_do", notes: "x" })).rejects.toThrow(/sign in|only/i);
      await expect(youBothSummary(who, "x-1")).rejects.toThrow(/sign in|only/i);
    }
    expect(await helperState(as(C))).toBeNull();
    expect(get<{ n: number }>("select count(*) as n from audit_log where kind like 'ai.%'").n).toBe(0);
  });
});

// Monday Highlights (SYE-84): admins only; nobody else reads the list, picks or takes a pick back.
describe("monday highlights", () => {
  it("refuses anon, a pending and an approved member; an admin reads it", () => {
    for (const who of [anon(), as(C), as(B)]) {
      throwsAccess(() => adminHighlights(who));
      throwsAccess(() => pickHighlight(who, { week: "2099-01-05", member: B }));
      throwsAccess(() => clearHighlight(who, { week: "2099-01-05" }));
    }
    expect(get<{ n: number }>("select count(*) as n from monday_highlights").n).toBe(0);
    expect(Array.isArray(adminHighlights(as(A)).candidates)).toBe(true);
  });
});

// The Zoom calendar: approved members whose tier may host ask and withdraw their own; only an admin reads and answers them.
describe("zoom calendar", () => {
  it("refuses anon and a pending member everything, and a member the admins' side", () => {
    for (const who of [anon(), as(C)]) {
      throwsAccess(() => zoomCalendar(who));
      throwsAccess(() => askToHost(who, { month: "2099-01", topic: "Mine" }));
    }
    throwsAccess(() => withdrawZoom(anon(), { id: "x" }));
    throwsAccess(() => myZooms(anon()));
    for (const who of [anon(), as(C), as(B)]) {
      throwsAccess(() => adminZoomHosts(who));
      throwsAccess(() => decideZoomHost(who, { id: "x", was: "requested", status: "confirmed" }));
    }
    expect(get<{ n: number }>("select count(*) as n from zoom_hosts").n).toBe(0);
    expect(zoomCalendar(as(A))).toHaveLength(12);
    expect(adminZoomHosts(as(A))).toEqual([]);
  });
});

// My market (SYE-65): approved members and admins keep and read listings, only of listed members; only an admin takes one down.
describe("market", () => {
  const [S, R] = [id("9e71"), id("9e72")];
  beforeAll(() => {
    for (const [who, mail] of [[S, "market-s@x.test"], [R, "market-r@x.test"]] as const) {
      addUser(who, mail);
      run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = 'Mar' where id = ?", who);
    }
  });
  it("refuses anon and a pending member: no listing kept, none read", () => {
    for (const who of [anon(), as(C)]) {
      throwsAccess(() => saveMarketItem(who, { kind: "give", title: "Lamp" }));
      throwsAccess(() => ownMarket(who));
    }
    saveMarketItem(as(S), { kind: "give", title: "Lamp" });
    for (const who of [anon(), as(C)]) expect(marketTab(who, `m-${cat(S)}`)).toBeNull();
    expect(marketTab(as(R), `m-${cat(S)}`)!.items.map((i) => i.title)).toEqual(["Lamp"]);
  });
  it("lets only an admin take a listing down", () => {
    const item = ownMarket(as(S)).items[0]!;
    for (const who of [anon(), as(C), as(R)]) throwsAccess(() => removeMarketItem(who, { id: item.id, confirm: true }));
    expect(removeMarketItem(as(A), { id: item.id, confirm: true })).toEqual({ removed: true });
  });
});

// Bring a guest (SYE-70): members whose tier has it invite, only admins write the waiver, and a guest's link is the
// only credential that opens an invitation. Each refusal here comes before Cal is asked.
describe("bring a guest", () => {
  const [Gt, Mg] = [id("9f71"), id("9f72")];
  beforeAll(() => {
    for (const [who, mail, tier] of [[Gt, "guest-tier@x.test", "guest"], [Mg, "guest-member@x.test", "member"]] as const) {
      addUser(who, mail);
      run("update profiles set status = 'approved', tier = ? where id = ?", tier, who);
    }
  });
  it("only an admin reads or writes the waiver", () => {
    for (const who of [anon(), as(C), as(Mg)]) {
      throwsAccess(() => adminGuestWaiver(who));
      throwsAccess(() => setGuestWaiver(who, { body: "Waiver" }));
    }
    expect(setGuestWaiver(as(A), { body: "Waiver" }).body).toBe("Waiver");
  });
  it("refuses an invitation from anon, a pending account and the Guest tier; withdrawing is members only", async () => {
    const guest = { eventUid: "ev-9", name: "Fran", email: "fran@x.test" };
    await expect(inviteGuest(anon(), guest)).rejects.toThrow(/sign in/i);
    await expect(inviteGuest(as(C), guest)).rejects.toThrow(/Members only/);
    await expect(inviteGuest(as(Gt), guest)).rejects.toMatchObject({ code: "TIER_LOCKED" });
    throwsAccess(() => withdrawGuest(anon(), { eventUid: "ev-9" }));
    throwsAccess(() => withdrawGuest(as(C), { eventUid: "ev-9" }));
    expect(await bringGuestView(anon(), { eventUid: "ev-9" })).toEqual({ state: "off" });
    expect(await bringGuestView(as(C), { eventUid: "ev-9" })).toEqual({ state: "off" });
  });
  it("opens and accepts nothing without a live guest link", async () => {
    for (const token of [undefined, "x", "a".repeat(43)]) {
      expect(await openGuestInvite(anon(), { token }, "policy")).toBeNull();
      await expect(acceptGuestInvite(anon(), { token, waiver: "Waiver" }, "policy")).rejects.toMatchObject({ status: 404 });
    }
  });
});

// Tier gating (SYE-66): what an account may do comes only from her stored tier and status (src/server/entitlements.ts,
// the table in src/features/membership/plans.ts). Pending, declined and signed-out accounts get nothing gated; the guest
// tier gets none of the Member extras; Nonprofit gets Business's; an admin is not limited.
describe("entitlements by tier", () => {
  const [Gu, Me, Bu, Np, Pe, De] = [id("3a1"), id("3a2"), id("3a3"), id("3a4"), id("3a5"), id("3a6")];
  const extra = [id("3b1"), id("3b2"), id("3b3"), id("3b4"), id("3b5"), id("3b6"), id("3b7")];
  const slugOf = (who: string) => `m-${cat(who)}`;
  beforeAll(() => {
    for (const [who, tier] of [[Gu, "guest"], [Me, "member"], [Bu, "business"], [Np, "nonprofit"]] as const) {
      addUser(who, `tier-${tier}@x.test`);
      run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = ?, tier = ? where id = ?", `Tier ${tier}`, tier, who);
    }
    addUser(Pe, "tier-pending@x.test");
    addUser(De, "tier-declined@x.test");
    run("update profiles set status = 'declined' where id = ?", De);
    extra.forEach((who, i) => {
      addUser(who, `tier-extra-${i}@x.test`);
      run("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = ? where id = ?", `Extra ${i}`, who);
    });
  });
  it("the read model: signed out refused; pending and declined get nothing, worded as waiting for approval", () => {
    expect(() => myEntitlements(anon())).toThrow(/sign in/i);
    for (const who of [Pe, De]) {
      const e = myEntitlements(as(who));
      expect(e.standing).toBe("none");
      expect(Object.values(e.features).every((f) => !f.allowed)).toBe(true);
      expect(e.features.guestbook.locked).toBe("Guestbook unlocks once you’re welcomed in.");
      expect(Object.values(e.limits).every((n) => n === 0)).toBe(true);
    }
  });
  it("the read model: guest, member, business and nonprofit get their tier's row; an admin is not limited", () => {
    const g = myEntitlements(as(Gu));
    expect([g.standing, g.tier, g.benefits]).toEqual(["member", "guest", "guest"]);
    // Reading the directory is every approved member's (owner, 2026-12-24); whose members is reach.ts's.
    expect(Object.entries(g.features).filter(([, f]) => f.allowed).map(([name]) => name)).toEqual(["directory"]);
    expect(g.features.guestbook.locked).toBe("Guestbook comes with Member. Become a Member.");
    expect(g.limits).toEqual({ introductionsPerDay: 0, articlesPerMonth: 0, featuredArticlesPerQuarter: 0, freeWorkshopTicketsPerYear: 0, headshotRefreshesPerYear: 0, coffeeRequestsPerDay: 0, aiDraftsPerDay: 0, aiSummariesPerDay: 0 });
    const m = myEntitlements(as(Me));
    for (const f of ["guestbook", "meToo", "introductions", "bookCoffee", "share", "weeklyAnswer", "articles", "marketSell", "directory", "citywideDirectory", "chatRooms", "follow", "enquire"] as const) expect(m.features[f].allowed).toBe(true);
    for (const f of ["citywideRooms", "marketOffers", "leadForm", "profileStats", "goldRibbon", "featuredArticles"] as const) expect(m.features[f].allowed).toBe(false);
    expect(m.features.citywideRooms.locked).toBe("Chat rooms in other constellations come with Business. Upgrade to Business.");
    expect([m.limits.introductionsPerDay, m.limits.articlesPerMonth]).toEqual([5, 1]);
    for (const who of [Bu, Np]) {
      const b = myEntitlements(as(who));
      expect(b.benefits).toBe("business");
      expect(Object.values(b.features).every((f) => f.allowed)).toBe(true);
      expect(b.limits).toEqual({ introductionsPerDay: 5, articlesPerMonth: 2, featuredArticlesPerQuarter: 1, freeWorkshopTicketsPerYear: 4, headshotRefreshesPerYear: 1, coffeeRequestsPerDay: 5, aiDraftsPerDay: 10, aiSummariesPerDay: 20 });
    }
    const a = myEntitlements(as(A));
    expect(a.standing).toBe("admin");
    expect(Object.values(a.features).every((f) => f.allowed)).toBe(true);
    expect(Object.values(a.limits).every((n) => n === null)).toBe(true);
  });
  it("introduce me: the guest tier is refused before anything is stored; an admin has no daily allowance", () => {
    const before = get<{ n: number }>("select count(*) as n from referrals").n;
    expect(() => introduce(as(Gu), { a: cat(extra[0]), b: cat(extra[1]) })).toThrow(/comes with Member/);
    expect(() => introductionChoices(as(Gu), { a: cat(extra[0]) })).toThrow(/comes with Member/);
    expect(get<{ n: number }>("select count(*) as n from referrals").n).toBe(before);
    for (const b of extra.slice(1)) introduce(as(A), { a: cat(extra[0]), b: cat(b) });
    expect(get<{ n: number }>("select count(*) as n from referrals where introducer_id = ?", A).n).toBe(6);
  });
  // Owner's request, 2026-12-24, over SYE-67's ruling (Tiers §2 "Directory and chat rooms: No"): "free members should be
  // only allowed to see members on their own constellation. paid member can see all".
  it("the guest tier reads the members of her own constellation (directory, cards, profiles and their tabs), and nobody elsewhere", () => {
    saveLexicon(as(Me), { answers: { book: { kind: "title", title: "Guest-check book" } } });
    setGuestbookVisibility(as(Me), { visibility: "members" });
    run("insert into weekly_questions (week, question) values ('2026-11-30', 'Guest-check question?') on conflict do nothing");
    run("insert into weekly_answers (week, user_id, answer) values ('2026-11-30', ?, 'Member answer')", Me);
    saveMarketItem(as(Me), { kind: "give", title: "Guest-check lamp" });
    const slug = slugOf(Me);
    const reads = (who: string) => [
      directory(as(who)).some((m) => m.name === "Tier member"), lexiconDirectory(as(who)).some((c) => c.name === "Tier member"), memberPage(as(who), cat(Me)) !== null,
      lexiconProfile(as(who), slug) !== null, tabVisibleTo(db, as(who).actor, Me, "favorites"), guestbook(as(who), slug) !== null,
      profileWeekly(as(who), slug).some((x) => x.answer === "Member answer"), marketTab(as(who), slug)?.items.some((i) => i.title === "Guest-check lamp") === true,
    ];
    const all = Array(8).fill(true) as boolean[], none = Array(8).fill(false) as boolean[];
    const move = (hood: string) => run("update profiles set neighborhood = ? where id = ?", hood, Me);
    expect([reads(Gu), reads(Bu)]).toEqual([all, all]); // both in Western Queens
    expect(guestbook(as(Gu), slug)!.canWrite).toBe(false);
    move("Greenpoint");
    expect([reads(Gu), reads(Bu), reads(Np), reads(A)]).toEqual([none, all, all, all]);
    expect(intros(as(Gu), null).map((m) => m.name)).not.toContain("Tier member");
    move("Astoria");
    expect(lexiconProfile(as(Gu), slugOf(Gu))!.card.name).toBe("Tier guest");
    expect(lexiconProfile(as(Gu), slugOf(Gu))!.neighbors.length).toBeGreaterThan(0);
    expect(tabVisibleTo(db, as(Gu).actor, Gu, "favorites")).toBe(true);
    for (const who of [Me, Bu, Np, A]) {
      expect(directory(as(who)).length).toBeGreaterThan(0);
      expect(lexiconProfile(as(who), slugOf(Me))).not.toBeNull();
    }
    expect(viewer(as(Gu)).locked).toEqual({
      citywideDirectory: "The directory of all five constellations comes with Member. Become a Member.", chatRooms: "Chat rooms come with Member. Become a Member.",
      follow: "Following members comes with Member. Become a Member.", bookCoffee: "Book a coffee comes with Member. Become a Member.",
      introductions: "Introduce me comes with Member. Become a Member.", share: "Share (link and QR code) comes with Member. Become a Member.",
      feedPosts: "News feed posts come with Member. Become a Member.",
    });
    for (const who of [Me, Bu, A, Pe]) expect(viewer(as(who)).locked).toBeUndefined();
    // What her flag and the member nav say: Business benefits (Nonprofit has them), only as a member.
    for (const who of [Bu, Np]) expect(viewer(as(who)).business).toBe(true);
    for (const who of [Me, Gu, Pe]) expect(viewer(as(who)).business).toBeUndefined();
    // An admin's flag is the tier she has as a member; being an admin gives her none, and the read model still says admin.
    const own = get<{ status: string; tier: string }>("select status, tier from profiles where id = ?", A);
    const standing = (status: string, tier: string) => { run("update profiles set status = ?, tier = ? where id = ?", status, tier, A); return viewer(as(A)); };
    expect(standing("approved", "business")).toMatchObject({ admin: true, member: true, business: true });
    expect(myEntitlements(as(A)).standing).toBe("admin");
    expect(standing("approved", "member").business).toBeUndefined();
    expect(standing("pending", "business")).toMatchObject({ admin: true, member: false });
    expect(viewer(as(A)).business).toBeUndefined();
    standing(own.status, own.tier);
  });
  it("the guest tier reads the feed but neither posts nor replies", () => {
    const p = createPost(as(Me), { kind: "update", body: "Hello from a member", photos: [] }).id;
    expect(feed(as(Gu), {}).posts.map((x) => x.id)).toContain(p);
    expect(() => createPost(as(Gu), { kind: "update", body: "Guest post", photos: [] })).toThrow(/come with Member/);
    expect(() => reply(as(Gu), { postId: p, body: "Guest reply" })).toThrow(/come with Member/);
    throwsAccess(() => createPost(as(Pe), { kind: "update", body: "Pending post", photos: [] }));
    expect(reply(as(Bu), { postId: p, body: "Business reply" }).map((r) => r.body)).toContain("Business reply");
  });
  it("Me too: the guest tier gets no sharers and no counts", () => {
    saveLexicon(as(Me), { answers: { book: { kind: "title", title: "Tier Book" } } });
    saveLexicon(as(Bu), { answers: { book: { kind: "title", title: "Tier Book" } } });
    expect(meToo(as(Np), { slug: slugOf(Me), prompt: "book" }).map((c) => c.name)).toContain("Tier business");
    expect(meToo(as(Gu), { slug: slugOf(Me), prompt: "book" })).toEqual([]);
    const counts = (who: string) => lexiconProfile(as(who), slugOf(Me))!.tabs.flatMap((t) => t.answers).filter((x) => "meToo" in x && x.meToo);
    expect(counts(Np).length).toBeGreaterThan(0);
    expect(counts(Gu)).toEqual([]);
  });
  describe("this week's question", () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-16T15:00:00Z")); });
    afterAll(() => vi.useRealTimers());
    it("the guest tier reads it but may not answer; an answer she already gave she may take back", () => {
      setWeeklyQuestion(as(A), { week: "2026-12-14", question: "Tea or coffee?" });
      const q = weeklyQuestion(as(Gu))!;
      expect(q.canAnswer).toBe(false);
      expect(weeklyQuestion(as(Me))!.canAnswer).toBe(true);
      expect(() => answerWeekly(as(Gu), { answer: "Tea", revision: q.revision })).toThrow(/comes with Member/);
      run("insert into weekly_answers (week, user_id, answer) values ('2026-12-14', ?, 'Tea')", Gu);
      expect(answerWeekly(as(Gu), { answer: null })!.mine).toBeNull();
      expect(answerWeekly(as(Me), { answer: "Coffee", revision: q.revision })!.mine).toBe("Coffee");
      removeWeeklyQuestion(as(A), { week: "2026-12-14", confirm: true });
    });
  });
});

/** Every server function the browser can call, by export name. */
async function serverFunctionNames(): Promise<string[]> {
  const modules = await Promise.all([
    import("@/features/auth/fns"), import("@/features/members/fns"), import("@/features/events/fns"),
    import("@/features/applications/fns"), import("@/features/neighborhoods/fns"), import("@/features/admin/fns"),
    import("@/features/admin/approval-email"), import("@/features/member-links/fns"), import("@/features/forms/fns"),
    import("@/features/calendar-feed/fns"), import("@/features/lexicon/fns"), import("@/features/guestbook/fns"), import("@/features/weekly/fns"), import("@/features/introductions/fns"), import("@/features/coffee/fns"), import("@/features/highlights/fns"),
    import("@/features/membership/fns"), import("@/features/market/fns"), import("@/features/articles/fns"), import("@/features/guest-invites/fns"), import("@/features/leads/fns"),
    import("@/features/automations/fns"),
  ]);
  return modules.flatMap((m) => Object.keys(m));
}

// Last, so its user and applications shift no fixture above. /account's locked panel offers /join only to someone
// with no application of her own; an unlinked one with the same email doesn't count, and nobody sees anyone else's.
describe("own profile: hasApplication", () => {
  it("is true only once an application is linked to her, with the date she sent it", () => {
    const H = id("ab0");
    addUser(H, "applies@x.test");
    apply(null, "applies@x.test", "Same Email, Not Linked");
    expect(ownProfile(as(H))!.hasApplication).toBe(false);
    expect(ownProfile(as(H))!.appliedAt).toBeUndefined();
    expect(ownProfile(as(C))!.hasApplication).toBe(false);
    apply(H, "applies@x.test", "Hana");
    expect(ownProfile(as(H))!.hasApplication).toBe(true);
    const sent = db.prepare("select created_at from applications where user_id = ?").get(H) as { created_at: string };
    expect(ownProfile(as(H))!.appliedAt).toBe(sent.created_at);
    // A newer one closed as a duplicate is no longer the one under review, so the older one's date stands.
    db.prepare("insert into applications (user_id, email, full_name, created_at, closed_as) values (?, 'applies@x.test', 'Hana', '2099-01-02T00:00:00.000Z', 'duplicate')").run(H);
    expect(ownProfile(as(H))!.appliedAt).toBe(sent.created_at);
    db.prepare("update applications set closed_as = 'duplicate' where user_id = ?").run(H);
    expect(ownProfile(as(H))!).toMatchObject({ hasApplication: true, appliedAt: undefined });
    expect(ownProfile(as(C))!.hasApplication).toBe(false);
    throwsAccess(() => ownProfile(anon()));
  });
});

// Email automations (migration 0077): admins only. Nobody else lists, reads, draws, switches on, enrolls into or tests
// one, and nothing is written or mailed for them.
describe("email automations", () => {
  it("refuses anon, a pending and an approved member every function, and an admin passes", () => {
    const { id: automation } = createAutomation(as(A), { name: "Policy check" });
    const graph = { nodes: [{ id: "t", kind: "trigger", x: 0, y: 0, config: { trigger: "manual" } }], edges: [] };
    const before = get<{ n: number }>("select (select count(*) from automations) + (select count(*) from outbox) + (select count(*) from automation_runs) as n").n;
    for (const who of [anon(), as(C), as(B)]) {
      throwsAccess(() => listAutomations(who));
      throwsAccess(() => getAutomation(who, { id: automation }));
      throwsAccess(() => automationOptions(who));
      throwsAccess(() => createAutomation(who, { name: "Mine" }));
      throwsAccess(() => saveAutomation(who, { id: automation, name: "Mine", graph }));
      throwsAccess(() => setAutomationStatus(who, { id: automation, on: true }));
      throwsAccess(() => duplicateAutomation(who, { id: automation }));
      throwsAccess(() => deleteAutomation(who, { id: automation }));
      throwsAccess(() => automationRuns(who, { id: automation }));
      throwsAccess(() => stopRun(who, { runId: "r" }));
      throwsAccess(() => memberChoices(who, { q: "Member" }));
      throwsAccess(() => enrollMembers(who, { id: automation, memberIds: [B] }));
      throwsAccess(() => sendTestEmail(who, { subject: "S", body: "B" }));
    }
    expect(get<{ n: number }>("select (select count(*) from automations) + (select count(*) from outbox) + (select count(*) from automation_runs) as n").n).toBe(before);
    expect(listAutomations(as(A)).map((a) => a.id)).toContain(automation);
    deleteAutomation(as(A), { id: automation });
  });
});

// Admin Mail (design TWCN-17 §6): admins only; nobody else lists, opens, files, answers or connects the club's mail, and
// a refusal comes before any request reaches Google.
describe("admin mail", () => {
  it("refuses anon, a pending and an approved member before Google is asked", async () => {
    // Not vi.stubEnv: unstubbing would also drop this suite's DATA_DIR.
    const GMAIL = GMAIL_ENV;
    Object.assign(process.env, GMAIL);
    const network = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", network);
    try {
      for (const who of [anon(), as(C), as(B)]) {
        await expect(mailOverview(who, {})).rejects.toThrow(/sign in|only/i);
        await expect(openMail(who, { id: "m1" })).rejects.toThrow(/sign in|only/i);
        await expect(changeMail(who, { id: "m1", action: "archive" })).rejects.toThrow(/sign in|only/i);
        await expect(replyMail(who, { id: "m1", text: "Hi" })).rejects.toThrow(/sign in|only/i);
        await expect(replyToInbox(who, { id: "m1", text: "Hi" })).rejects.toThrow(/sign in|only/i);
        expect(() => connectGmail(who)).toThrow(/sign in|only/i);
        await expect(disconnectGmail(who)).rejects.toThrow(/sign in|only/i);
        expect((await gmailAttachmentRequest(who.db, who.actor, "m1", "1")).status).toBeGreaterThanOrEqual(401);
      }
      expect(network).not.toHaveBeenCalled();
      expect((await mailOverview(as(A), {})).connected).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      for (const name of Object.keys(GMAIL)) delete process.env[name];
    }
  });
});
