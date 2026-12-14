// The admin actions Eve is not given, each with its reason (TWCN-20); coverage.test.ts fails on any admin action that
// has neither an operation nor a line here. Keys are `<path under src>#<function>`.
export const EVE_EXCEPTIONS: Record<string, string> = {
  // Files: Eve has none to send. The admin uploads on the page; Eve can then set what refers to it.
  "features/admin/admin.server.ts#neighborhoodLogoRequest": "A neighborhood logo is a file upload from the admin's own device; Eve has no file to send.",
  "features/admin/admin.server.ts#saveNeighborhoodLogo": "Stores the uploaded logo file for neighborhoodLogoRequest; Eve has no file to send.",
  "features/members/members.server.ts#uploadImageRequest": "An event cover or a member's photo is a file upload from the admin's own device; Eve has no file to send.",
  "features/admin/member-photo.server.ts#setMemberPhoto": "Stores the member's photo uploaded through uploadImageRequest; Eve has no file to send, and takes one away with remove_member_photo.",
  // Downloads: the same rows reach Eve through the list reads.
  "features/forms/forms.server.ts#formResponsesCsv": "A CSV download for the admin's device; Eve reads the same answers through list_forms.",
  // Previews the pages show before a save: Eve's confirm card is that preview, read again at Confirm.
  "features/cal/cal.server.ts#changePreview": "The event page's preview of whom a change emails; update_event's confirm card reads the same guests itself.",
  "features/cal/cal.server.ts#cancelPreview": "The event page's preview of whom a cancel emails; cancel_event's confirm card reads the same guests itself.",
  "features/cal/cal.server.ts#eventTypeChange": "The first step of saveEventType (save_appointment_type), which reads the type from Cal afresh; not an action of its own.",
  "features/admin/billing-actions.server.ts#paymentAction": "The page's one entry point that hands each payment action to its own function; Eve calls those functions directly.",
  // Google's consent needs the admin in her own browser.
  "features/mail/mail.server.ts#openThread": "The Mail tab's conversation view, which marks every message in it read; Eve reads a conversation's messages one at a time through open_mail, which leaves them unread.",
  "features/mail/mail.server.ts#connectGmail": "Connecting Gmail is Google's consent screen in the admin's own browser; no assistant can give that consent.",
  "features/mail/mail.server.ts#disconnectGmail": "Disconnecting Gmail can only be undone through Google's consent screen in her own browser, so Eve doesn't do it.",
  // Her own account settings, not the admin area (Account → Notifications); Eve never acts on an admin's settings.
  "features/notifications/prefs.server.ts#setNotificationPref": "The admin's own Account → Notifications choices: account settings, outside the admin area, which Eve never changes.",
  "features/notifications/push.server.ts#setPushPref": "The admin's own browser-push choices on Account → Notifications: account settings, which Eve never changes.",
  // Email automations (/admin/automations): Eve reads them (list_automations, get_automation, list_automation_runs,
  // get_automation_options) but writes none. An automation is a graph drawn on the builder's canvas, and turning one into mail is the admin's own act.
  "features/automations/automations.server.ts#createAutomation": "An automation is drawn on the builder's canvas, arrow by arrow; a new one is a draft that only the canvas fills in.",
  "features/automations/automations.server.ts#saveAutomation": "Saves the graph the admin drew on the builder's canvas; a model writing a whole graph of emails is not a change a confirm card can show knowingly.",
  "features/automations/automations.server.ts#setAutomationStatus": "Switching an automation on is what lets it email members; it stays the admin's own act on the builder, never a change Eve prepares.",
  "features/automations/automations.server.ts#duplicateAutomation": "Copies a drawn graph as a new draft for the admin to edit on the canvas; nothing Eve could go on to do with it.",
  "features/automations/automations.server.ts#deleteAutomation": "Deleting an automation takes back its unsent mail and every member's run history; the admin does it on the builder, where she sees them.",
  "features/automations/automations.server.ts#stopRun": "Stopping a member's run is done from the Runs tab beside her run's history; Eve reads that history with list_automation_runs.",
  "features/automations/automations.server.ts#memberChoices": "The Runs tab's name search for adding members by hand; Eve has no enrolment to make, so no picker to fill.",
  "features/automations/automations.server.ts#enrollMembers": "Adding members to a manual automation emails each of them; it stays the admin's own act of sending, never one Eve prepares.",
  "features/automations/automations.server.ts#sendTestEmail": "Sends the email being drawn, saved or not, to the admin's own address; it belongs to the builder in her own browser.",
  // Eve's own machinery.
  "features/eve/eve.server.ts#proxyEve": "The admin's chat with Eve itself.",
  "features/eve/eve.server.ts#toolRequest": "Eve's own calls into the app; every operation goes through it.",
  "features/eve/eve.server.ts#propose": "Eve preparing a change; every write goes through it.",
  "features/eve/eve.server.ts#listProposals": "The admin's own list of the changes Eve has prepared for her.",
  "features/eve/eve.server.ts#decideProposal": "The admin's own Confirm, Cancel or Undo; the model can never reach it.",
};
