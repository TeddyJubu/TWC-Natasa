// Everything: every admin page by area, with what it holds, so nothing is more than one press from Home. Look: foot.css.
import { ADMIN_AREAS } from "@/app/layout/shell-nav";
import { useMailOn } from "../waiting";
import { Block, PageLink } from "./block";
import { pageName, type HomePage } from "./pages";

export function Everything() {
  const mailOn = useMailOn();
  return (
    <Block id="home-everything" title="Everything">
      <div className="grid gap-8 sm:grid-cols-2 xl:grid-cols-4">
        {ADMIN_AREAS.map((area) => {
          const pages: HomePage[] = [...(area.forms ? ["forms" as const] : []), ...area.sections.filter((s) => s !== "mail" || mailOn)];
          return (
            <div key={area.label}>
              <h3 className="text-[15px] font-semibold">{area.label}</h3>
              <ul>{pages.map((p) => <li key={p}><PageLink page={p} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{pageName(p)}</PageLink></li>)}</ul>
            </div>
          );
        })}
      </div>
    </Block>
  );
}
