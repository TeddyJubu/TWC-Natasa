// Every specimen file of the component library, found by its place: a new file in ./library/ is on the workbench.
import type { Entry, Group } from "./library-kit";

const files = import.meta.glob<{ default: Entry }>("./library/*.tsx", { eager: true });
export const library: Entry[] = Object.values(files).map((f) => f.default).sort((a, b) => a.name.localeCompare(b.name));
export const GROUPS: Group[] = ["Actions", "Forms", "Overlays", "Display", "Navigation", "Public sections", "Members", "Events", "Admin", "Eve"];
