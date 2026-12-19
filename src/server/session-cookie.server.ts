// Whether this request carries a session cookie at all, for a page whose HTML is the visitor's or the waiting member
// frame (/directory). It proves nothing about who she is: no session is read, and the browser asks the server next.
import { getRequestHeaders } from "@tanstack/react-start/server";
import { getSessionCookie } from "better-auth/cookies";

export const hasSessionCookie = (headers: Headers = getRequestHeaders() as unknown as Headers) => !!getSessionCookie(headers);
