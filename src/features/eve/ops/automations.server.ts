// Eve's reads of the email automations (/admin/automations; docs/agents/admin.md, "Email automations"): the page's own
// functions, so she sees what the admin sees, members by name and never by address. She is given no write: an
// automation is drawn on the builder's canvas, and switching one on, adding members to it or sending a test is the
// admin's own act of sending mail (each named in coverage.ts's EVE_EXCEPTIONS with its reason).
import { automationOptions, automationRuns, getAutomation, listAutomations } from "@/features/automations/automations.server";
import { read, type EveOperation } from "../define.server";

export const AUTOMATION_OPS: Record<string, EveOperation> = {
  list_automations: read("automations", "List the email automations, each with its trigger, whether it is on, and how many runs and emails it has", "{}", (c) => listAutomations(c)),
  get_automation: read("automations", "Read one email automation: its steps (trigger, emails, waits, conditions), their arrows and what keeps it from being switched on", "{ id }", (c, i) => getAutomation(c, i)),
  get_automation_options: read("automations", "List the neighborhoods an automation's yes-or-no step can ask about, by slug and name", "{}", (c) => automationOptions(c)),
  list_automation_runs: read("automations", "List one email automation's runs, newest first, 25 a page: whom each is for, where it stands and what happened at each step", "{ id, page? }", (c, i) => automationRuns(c, i)),
};
