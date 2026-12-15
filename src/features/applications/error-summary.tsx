// Every error at once, each beside its field and listed in one focused summary whose links reach them: the /join
// pattern, shared by the custom forms, the member review and the Spotlight (audit A-52).
import type * as React from "react";
import { ErrorSummary as Summary } from "@/ui";
import { focusField } from "./form-errors";

export const ErrorSummary = (props: Omit<React.ComponentProps<typeof Summary>, "onGo">) => <Summary {...props} onGo={focusField} />;
