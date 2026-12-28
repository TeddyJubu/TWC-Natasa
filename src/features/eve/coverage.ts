// The admin actions Eve is not given, each with its reason (TWCN-20); coverage.test.ts fails on any admin action that
// has neither an operation nor a line here. Keys are `<path under src>#<function>`.
/** One reason for several functions. */
const each = (why: string, keys: string[]): Record<string, string> => Object.fromEntries(keys.map((key) => [key, why]));

export const EVE_EXCEPTIONS: Record<string, string> = {
  // Files: Eve has none to send. The admin uploads on the page; Eve can then set what refers to it.
  "features/admin/approve-welcome.server.ts#approveNow": "The synchronous step inside an approval: Eve's approve card runs it through the page's own function, and its decision card rehearses it (cards.server.ts).",
  "features/admin/approve-welcome.server.ts#approveAllPending": "The page's one-off \"Approve all waiting\" catch-up, with no welcome email; Eve approves one person at a time through approve_application, each on its own confirm card.",
  "features/admin/decline-email.server.ts#declineNow": "The synchronous step inside decline_and_email: Eve runs it through the page's own function, and her decision card rehearses it (cards.server.ts).",
  "features/admin/admin.server.ts#neighborhoodLogoRequest": "The upload route the admin's neighborhood-logo attachment goes through; Eve's set_neighborhood_logo takes the stored upload, never the request.",
  "features/members/members.server.ts#uploadImageRequest": "The upload route the admin's member-photo and event-cover attachments go through; Eve's writes take the stored upload, never the request.",
  // Previews the pages show before a save: Eve's confirm card is that preview, read again at Confirm.
  "features/cal/cal.server.ts#cancelPreview": "The event page's preview of whom a cancel emails; cancel_event's confirm card reads the same guests itself.",
  "features/cal/cal.server.ts#eventTypeChange": "The first step of saveEventType (save_appointment_type), which reads the type from Cal afresh; not an action of its own.",
  "features/admin/billing-actions.server.ts#paymentAction": "The page's one entry point that hands each payment action to its own function; Eve calls those functions directly.",
  // Google's consent needs the admin in her own browser.
  "features/mail/mail.server.ts#connectGmail": "Connecting Gmail is Google's consent screen in the admin's own browser; no assistant can give that consent.",
  "features/mail/mail.server.ts#disconnectGmail": "Disconnecting Gmail can only be undone through Google's consent screen in her own browser, so Eve doesn't do it.",
  // Her own account settings, not the admin area (Account → Notifications); Eve never acts on an admin's settings.
  "features/notifications/prefs.server.ts#setNotificationPref": "The admin's own Account → Notifications choices: account settings, outside the admin area, which Eve never changes.",
  "features/notifications/push.server.ts#setPushPref": "The admin's own browser-push choices on Account → Notifications: account settings, which Eve never changes.",
  // Email automations (/admin/automations): Eve reads them and prepares new ones, changes, copies and deletions as
  // confirm cards (ops/automations.server.ts). Every act that sends mail stays the admin's own on the builder.
  // setAutomationStatus and stopRun have operations that only hold mail back, so they are no exceptions here:
  // switch_automation_off always sends `on: false` (switching one ON is never Eve's), stop_automation_run stops one run.
  "features/automations/automations.server.ts#memberChoices": "The People tab's name search for adding members by hand; Eve has no enrolment to make, so no picker to fill.",
  "features/automations/automations.server.ts#enrollMembers": "Adding members to a manual automation emails each of them; it stays the admin's own act of sending, never one Eve prepares.",
  "features/automations/automations.server.ts#previewAutomationEmail": "Draws the email being written in the mail's own layout for the builder's preview; it reads nothing of any member and sends nothing, so Eve (whose cards print the words) has no use for it.",
  "features/automations/automations.server.ts#sendTestEmail": "Sends the email being drawn, saved or not, to the admin's own address; it belongs to the builder in her own browser.",
  // Eve's own machinery.
  "features/eve/eve.server.ts#proxyEve": "The admin's chat with Eve itself.",
  "features/eve/eve.server.ts#toolRequest": "Eve's own calls into the app; every operation goes through it.",
  "features/eve/eve.server.ts#propose": "Eve preparing a change; every write goes through it.",
  "features/eve/eve.server.ts#listProposals": "The admin's own list of the changes Eve has prepared for her.",
  "features/eve/eve.server.ts#listUndos": "The admin's own list of what she can still undo.",
  "features/eve/eve.server.ts#decideProposal": "The admin's own Confirm, Cancel or Undo; the model can never reach it.",
  "features/eve/ops/downloads.server.ts#listDownloads": "The admin's own list of the download cards Eve made her; the files come from the pages' own downloads.",
  "features/eve/ops/downloads.server.ts#dismissDownload": "The admin's own Dismiss on a download card; the model can never reach it.",
  "features/eve/flyer.server.ts#flyerPicture": "Hands an event flyer's picture to Eve's service for the vision model to read, at most three times; the model never sees it.",
  "features/eve/flyer.server.ts#recordReadings": "Takes the two readings of a flyer back from Eve's service and decides what they say; a read, which changes nothing.",
  "features/eve/uploads.server.ts#stageUpload": "Stores a picture the admin attached in her chat, through the app's upload routes; Eve only ever gets its opaque id.",
  // The owner has not decided yet whether Eve gets these: each line goes, or gets its own reason, with that decision.
  ...each("Reading the chat rooms: the owner has not decided yet whether Eve reads them; an admin reads them on /rooms.", [
    "features/rooms/rooms.server.ts#rooms", "features/rooms/rooms.server.ts#room", "features/rooms/rooms.server.ts#earlierMessages",
  ]),
  "features/rooms/rooms.server.ts#deleteMessage": "Removing a member's chat-room message: the owner has not decided yet whether Eve moderates the rooms; an admin removes one on /rooms.",
  "features/feed/feed.server.ts#reply": "Replying in the newsfeed as the admin: the owner has not decided yet whether Eve writes there; she removes posts and replies with delete_post and delete_reply.",
  "features/feed/social.server.ts#clearReports": "Keeping a reported post up: the owner has not decided yet whether Eve reads reports; an admin decides under Reported on /feed, and Eve can remove a post with delete_post.",
  ...each("The admin's own view of the feed: the count behind \"new posts\", and one post drawn again after she changed it; Eve reads the feed with her own read of it (catalog.server.ts).", [
    "features/feed/feed.server.ts#feedNews", "features/feed/feed.server.ts#drawPost",
  ]),
  ...each("The admin's own bell, notification and push settings: the owner has not decided yet whether Eve reads them.", [
    "features/notifications/bell.server.ts#bellView", "features/notifications/bell.server.ts#markBellRead",
    "features/notifications/prefs.server.ts#notificationsView", "features/notifications/push.server.ts#pushView",
  ]),
  // The admin acting for herself on the members' pages, where being an admin only opens the door a member has.
  ...each("The admin's own place in the chat rooms (her messages, joining, showing as online), never an act on a member.", [
    "features/rooms/rooms.server.ts#sendMessage", "features/rooms/rooms.server.ts#joinRoom", "features/rooms/rooms.server.ts#setOnline", "features/rooms/rooms.server.ts#heartbeat",
  ]),
  ...each("The admin's own answer to an event; Eve sets anyone's, hers too, with add_event_rsvp.", [
    "features/cal/cal.server.ts#memberEventRsvp", "features/cal/cal.server.ts#setMemberRsvp", "features/cal/cal.server.ts#setMemberWaitlist",
  ]),
  "features/cal/cal.server.ts#ticketEvent": "The first step of someone buying a ticket for herself; no admin action.",
  "features/guestbook/guestbook.server.ts#writeGuestbookNote": "A member's own note in another's Guestbook; being an admin alone doesn't allow it. Eve removes one with remove_guestbook_note.",
  "features/calendar-feed/calendar-feed.server.ts#calendarFeedResponse": "The admin's own members' calendar, read by her calendar app through her private link.",
  // What an admin sees on the site's own pages: the same records reach Eve through her reads.
  ...each("An event as its public page shows it, drafts included for an admin; Eve reads events with list_events and get_event.", [
    "features/cal/cal.server.ts#getPublicEvent", "features/cal/cal.server.ts#listMemberEvents", "features/cal/cal.server.ts#listPublicEvents",
    "features/cal/cal.server.ts#memberFeedEvents", "features/cal/cal.server.ts#publicFeedEvents", "features/cal/cal.server.ts#coverSource",
  ]),
  "features/badges/badges.server.ts#memberBadges": "Every listed member's badges for the directory's cards; Eve reads a member's with get_member_badges.",
  ...each("The member directory and a profile's shared facts as the site draws them; Eve reads members with list_members and get_member_profile.", [
    "features/lexicon/lexicon.server.ts#lexiconDirectory", "features/lexicon/lexicon.server.ts#youBothFacts", "features/lexicon/lexicon.server.ts#meToo",
  ]),
  ...each("Whether this reader may see one tab of a profile: a rule the member pages ask, with no action of its own.", [
    "features/lexicon/lexicon.server.ts#tabVisibleTo", "features/lexicon/lexicon.server.ts#lookingForReadable",
  ]),
  ...each("This week's answers as the feed and a profile show them; Eve reads the questions with list_weekly_questions and removes an answer with remove_weekly_answer.", [
    "features/weekly/weekly.server.ts#weeklyQuestion", "features/weekly/weekly.server.ts#profileWeekly",
  ]),
  // Checks that read "is she an admin?" and give her nothing to do.
  "features/auth/viewer.server.ts#viewer": "Tells the browser who is signed in, so it draws the right pages; no action.",
  "features/leads/leads.server.ts#countView": "Leaves an admin's visits out of a member's page count; no action.",
  "features/roster/roster.server.ts#canSeeRoster": "Whether this reader may see the members' roster; a rule, not an action.",
  "features/mail/routes.server.ts#gmailCallbackRequest": "Google's answer after the consent screen in the admin's own browser, the second half of connectGmail.",
  "routes/_authenticated/_admin/route.tsx#Route": "Decides in the browser whether to draw the admin pages; the server checks every read and write again.",
};
