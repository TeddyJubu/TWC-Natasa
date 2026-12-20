// The pages Home leads to, and what each is called.
import { sectionItem, type AdminSection } from "@/app/layout/shell-nav";

/** A section of /admin, or the forms list, which has an address of its own. */
export type HomePage = AdminSection | "forms";
export const pageName = (page: HomePage) => (page === "forms" ? "Forms" : sectionItem(page).label);
