// Where /account's password and deletion rows get Better Auth's client. The page uses the real one; the workbench
// (src/showcase/) provides an inert stand-in, since these calls act on whoever's session the browser holds, not on
// the fictional member a specimen shows.
import * as React from "react";
import { getAuthClient } from "@/app/auth-client";

export type AccountAuthClient = Awaited<ReturnType<typeof getAuthClient>>;
export const AccountAuthContext = React.createContext<() => Promise<AccountAuthClient>>(getAuthClient);
export const useAccountAuth = () => React.useContext(AccountAuthContext);
