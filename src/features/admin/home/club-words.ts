// How the club's figures are written.
export const number = (n: number) => n.toLocaleString("en-US");
export const members = (n: number) => `${number(n)} ${n === 1 ? "member" : "members"}`;
/** "$2,145", and the cents only when there are some. */
export const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
export const monthName = (month: string, name: "long" | "short") => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: name, timeZone: "UTC" });
