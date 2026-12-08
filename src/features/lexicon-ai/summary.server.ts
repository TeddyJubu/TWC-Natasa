// Server-only: the cached "You both" sentence (SYE-94, docs/superpowers/specs/2026-12-07-lexicon-ai-design.md). A
// profile read takes the cached sentence when it was written from the same facts, or says one may be asked for. Writing
// one is lexicon-ai.server.ts's; this file only reads, so the profile read loads no model.
import { createHash } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { aiHelperOn } from "@/server/ai";
import { allowance, readsDirectory } from "@/server/entitlements";
import type { Limit } from "@/features/membership/plans";
import type { YouBoth } from "@/features/lexicon/prompts";

/** One shared fact reads fine as the plain line; a sentence is written only from two or more. */
export const SUMMARY_MIN_FACTS = 2;
export const SUMMARY_KIND = "ai.you_both";
export const DRAFT_KIND = "ai.draft";
const DAY_MS = 86_400_000;

/** The facts' fingerprint: the sentence stands while it is the same. */
export const factsHash = (facts: YouBoth[]) => createHash("sha256").update(JSON.stringify(facts.map((f) => [f.prompt, f.text]))).digest("hex");

/** Calls of one kind she made in the last 24 hours, from the audit rows written before each call. */
export function usedToday(db: DB, id: string, kind: string, now = Date.now()): number {
  return (db.prepare("select count(*) as n from audit_log where kind = ? and actor_id = ? and at > ?")
    .get(kind, id, new Date(now - DAY_MS).toISOString()) as { n: number }).n;
}

/** What is left of her daily allowance: Infinity for an admin, 0 without standing. */
export function leftToday(c: Ctx, kind: string, limit: Limit): number {
  if (!c.actor) return 0;
  const allowed = allowance(c.db, c.actor, limit);
  return allowed === Infinity ? Infinity : Math.max(0, allowed - usedToday(c.db, c.actor.id, kind));
}

/** The profile's summary fields for this reader: the cached sentence, a go-ahead to ask for one, or nothing. */
export function summaryState(c: Ctx, ownerId: string, facts: YouBoth[]): { youBothSummary: string } | { youBothAsk: true } | Record<string, never> {
  if (!c.actor || facts.length < SUMMARY_MIN_FACTS || !aiHelperOn() || !readsDirectory(c.db, c.actor)) return {};
  const row = c.db.prepare("select facts_hash, summary from you_both_summaries where reader_id = ? and owner_id = ?")
    .get(c.actor.id, ownerId) as { facts_hash: string; summary: string } | undefined;
  if (row && row.facts_hash === factsHash(facts)) return { youBothSummary: row.summary };
  return leftToday(c, SUMMARY_KIND, "aiSummariesPerDay") > 0 ? { youBothAsk: true } : {};
}
