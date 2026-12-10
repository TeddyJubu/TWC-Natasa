// Every error at once, each beside its field and listed in one focused summary whose links reach them: the /join
// pattern, shared by the custom forms, the member review and the Spotlight (audit A-52).
import * as React from "react";
import { Notice } from "./twc-fields";
import type { FieldError } from "./form-state";
import { focusField } from "./form-errors";

export function ErrorSummary({ errors, ref, id, className }: { errors: FieldError[]; ref?: React.Ref<HTMLElement>; id?: string; className?: string }) {
  if (!errors.length) return null;
  return (
    <Notice ref={ref} id={id} tabIndex={-1} role="alert" tone="danger" title={`Please fix ${errors.length} ${errors.length === 1 ? "answer" : "answers"} before sending`} className={className ?? "scroll-mt-28 outline-none"}>
      <ul className="flex flex-col gap-2.5">
        {errors.map((error) => (
          <li key={error.key}>
            {error.targetId
              ? <a href={`#${error.targetId}`} className="twc-hit underline underline-offset-2" onClick={(event) => { event.preventDefault(); focusField(error.targetId); }}>{error.question}</a>
              : <span>{error.question}</span>}
            <span className="block text-[13px] text-sb-danger">{error.message}</span>
          </li>
        ))}
      </ul>
    </Notice>
  );
}
