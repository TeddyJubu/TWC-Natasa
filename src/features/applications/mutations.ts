import { useMutation } from "@tanstack/react-query";
import type { ApplicationInput } from "./schema";
import { postApi } from "@/app/api";

/** One send of the form: its answers and the draft's key, the same on every attempt (audit A-26). */
export type ApplicationSend = { application: ApplicationInput; key: string };
/**
 * The server's answer for a paid plan while payments are on: step 5's link (`/join/pay?t=…`) when she sent it signed in,
 * else `emailed` (the link went only to the address applied with). Nothing otherwise.
 */
export type SendAnswer = { pay: string } | { emailed: true } | undefined;

/**
 * Saves the application; the server links it to the signed-in applicant when there is one (§2.6), and answers a
 * repeat of the key as it answered the first without storing a second one.
 */
export const submitApplication = ({ application, key }: ApplicationSend): Promise<SendAnswer> =>
  postApi<SendAnswer>("/api/applications", application, { "Idempotency-Key": key });

export const submitApplicationMutation = () => ({ mutationFn: submitApplication });

export const useSubmitApplication = () => useMutation(submitApplicationMutation());
