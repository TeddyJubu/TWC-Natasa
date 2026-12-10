// Admin Mail's people, read from the raw header values the server sends ("Maya Lee <maya@x.test>", a list for To).
// Words only: nothing here is linkified or trusted.

export type Person = { name: string; address: string };

/** The header's entries, split on the commas outside quotes and angle brackets. */
function entries(header: string): string[] {
  const out: string[] = [];
  let quoted = false, angled = false, buf = "";
  for (const ch of header) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "<" && !quoted) angled = true;
    else if (ch === ">" && !quoted) angled = false;
    if (ch === "," && !quoted && !angled) { out.push(buf); buf = ""; } else buf += ch;
  }
  out.push(buf);
  return out.map((e) => e.trim()).filter(Boolean);
}

function personOf(entry: string): Person {
  const m = /^(.*?)\s*<([^<>]*)>\s*$/.exec(entry);
  const address = (m ? m[2]! : entry).trim();
  const name = (m ? m[1]! : "").trim().replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1").trim();
  return { name: name || address, address };
}

/** Everyone a header names, in order. */
export const people = (header: string): Person[] => entries(header).map(personOf);

/** The first person a header names; an empty header is nobody, said as such. */
export const person = (header: string): Person => people(header)[0] ?? { name: "(nobody)", address: "" };

/** A header's people as one short line: "Maya Lee", "Maya Lee and 2 others". */
export function namesLine(header: string): string {
  const all = people(header);
  if (all.length === 0) return "(nobody)";
  const rest = all.length - 1;
  return rest === 0 ? all[0]!.name : `${all[0]!.name} and ${rest} ${rest === 1 ? "other" : "others"}`;
}
