import * as React from "react";
import { secondaryButton } from "@/app/layout/app-classes";

/** Long cards show a page of rows, then "Show more", so 100 members don't bury every card below them. */
const PAGE = 20;
export function usePage<T>(list: T[]) {
  const [limit, setLimit] = React.useState(PAGE);
  const left = list.length - limit;
  const more = left > 0 && (
    <div className="px-5 py-4 sm:px-7">
      <button type="button" className={secondaryButton} onClick={() => setLimit(limit + PAGE)}>
        Show {Math.min(left, PAGE)} more · {left} not shown
      </button>
    </div>
  );
  return { rows: list.slice(0, limit), more };
}
