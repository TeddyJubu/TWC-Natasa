import { postOnce } from "@/app/api";
import type { EventRequest } from "./event-request";

/** Sends an event idea or an offer to host; throws the server's message when it couldn't be delivered. */
export const sendEventRequest = (input: EventRequest): Promise<void> => postOnce<void>("/api/event-requests", input);
