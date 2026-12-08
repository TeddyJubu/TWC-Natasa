// The first line Reply by email starts with (InboxReply.tsx).

/** "Hi Maya," for a plain first name; "Hi," otherwise. Only a starting point: she edits it. */
export const greeting = (name: string) => {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}][\p{L}'’.-]{0,59}$/u.test(first) ? `Hi ${first},\n\n` : "Hi,\n\n";
};
