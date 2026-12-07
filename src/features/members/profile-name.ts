// Her name on her card: the one rule the /account form and saveProfile both run. 120 is what a profile holds
// (migration 0001's check, and the cut a sign-up name gets in auth.server.ts).

export const NAME_MAX = 120;
export const NAME_REQUIRED = "Please add your name.";
export const NAME_TOO_LONG = `Please keep your name under ${NAME_MAX} characters.`;

/** The trimmed name, or why it can't be saved. */
export function checkProfileName(value: unknown): { value: string } | { error: string } {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) return { error: NAME_REQUIRED };
  // Counted as SQLite counts: characters, so an emoji is one, not two UTF-16 units.
  if ([...name].length > NAME_MAX) return { error: NAME_TOO_LONG };
  return { value: name };
}
