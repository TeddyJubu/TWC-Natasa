/** CRM-010: JSON 404 for unknown `/api/*` (never the HTML app page). */
export const apiNotFound = () =>
  Response.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404, headers: { "Cache-Control": "no-store" } });
