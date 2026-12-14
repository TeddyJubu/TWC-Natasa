// Empty: a list with nothing in it, or a part that is closed to her. Look: empty.css.
import * as React from "react";
import { cn } from "@/index";
import { Icon, type IconName } from "./icon";

/** A dashed box that says what will be here (`title`, then a line) and what to do next (`action`: one link or button).
 *  `icon={null}` leaves the box to its words. */
export function Empty({ icon = "users", title, action, className, children }: {
  icon?: IconName | null; title?: React.ReactNode; action?: React.ReactNode; className?: string; children?: React.ReactNode;
}) {
  return (
    <div className={cn("air-empty", className)}>
      {icon && <span aria-hidden className="air-empty-stamp"><Icon name={icon} /></span>}
      <div className="air-empty-txt">
        {title && <p className="air-empty-title">{title}</p>}
        {typeof children === "string" ? <p>{children}</p> : children}
        {action && <div className="air-empty-act">{action}</div>}
      </div>
    </div>
  );
}
