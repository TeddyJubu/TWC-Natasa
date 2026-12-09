// Eve's People and Home operations beyond the catalogue's first ones (TWCN-20): each calls the admin page's own
// domain function, which starts with requireAdmin. A write carries its confirm card (`card`, cards.server.ts's shape).
import * as admin from "@/features/admin/admin.server";
import { adminRegistered2026 } from "@/features/admin/standing.server";
import { memberReviewHistory } from "@/features/member-links/member-links.server";
import { read, type EveOperation } from "../define.server";

export const PEOPLE_OPS: Record<string, EveOperation> = {
  get_admin_counts: read("people", "Show what is waiting on the admin Home page (new messages, pending applications, reviews, headshot requests)", "{}", (c) => admin.adminCounts(c)),
  list_admin_decisions: read("people", "List the last 100 approvals, declines, notes and neighborhood changes", "{}", (c) => admin.adminActions(c)),
  list_decision_emails: read("people", "Show whether each welcome and decline email was sent, is waiting or failed", "{}", 
    // One row per email, so a search or a page reaches it (the page's own shape is a map by topic).
    (c) => Object.entries(admin.decisionMails(c)).map(([topic, mail]) => ({ topic, ...mail }))),
  list_member_review_history: read("people", "List every member review, past ones included, by member", "{}",
    // One row per review, so a search finds hers and the rest page (the page's own shape is a map by member).
    (c) => Object.entries(memberReviewHistory(c)).flatMap(([memberId, reviews]) => reviews.map((review) => ({ memberId, ...review })))),
  list_registered_2026: read("people", "List the approved members who registered by 2026, with their founding cohort", "{}", (c) => adminRegistered2026(c)),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const PEOPLE_PENDING: Record<string, string> = {
  "features/admin/admin.server.ts#closeAsDuplicate": "TWCN-20 People PR",
  "features/admin/remove-application.server.ts#removeApplication": "TWCN-20 People PR",
  "features/admin/remove-import.server.ts#removeImportedMember": "TWCN-20 People PR",
  "features/admin/remove.server.ts#removeMember": "TWCN-20 People PR",
  "features/admin/remove-message.server.ts#removeMessage": "TWCN-20 People PR",
  "features/lexicon/lexicon.server.ts#setMemberTier": "TWCN-20 People PR",
  "features/admin/standing.server.ts#setFoundingCohort": "TWCN-20 People PR",
  "features/admin/standing.server.ts#setNonprofitVerified": "TWCN-20 People PR",
  "features/admin/standing.server.ts#setTierSource": "TWCN-20 People PR",
};
