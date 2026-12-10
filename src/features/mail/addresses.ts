// The addresses an admin types into To and Cc: one rule for the server's check and the Compose form's own.

export const ONE_ADDRESS = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;

/** Commas, semicolons or spaces between them; a <bracketed> one unwrapped; lower case. */
export const addressParts = (raw: string) => raw.split(/[\s,;]+/).map((a) => a.replace(/^<|>$/g, "").trim().toLowerCase()).filter(Boolean);

/** Every part that isn't one address, once each. */
export const badAddresses = (parts: readonly string[]) => [...new Set(parts.filter((a) => !ONE_ADDRESS.test(a) || a.length > 254))];

/** Names every bad one: "“x” isn’t an email address.", "“x” and “y” aren’t email addresses." */
export function notAddresses(bad: readonly string[]): string {
  const named = bad.map((a) => `“${a.slice(0, 80)}”`);
  if (named.length === 1) return `${named[0]} isn’t an email address.`;
  return `${named.slice(0, -1).join(", ")} and ${named.at(-1)} aren’t email addresses.`;
}
