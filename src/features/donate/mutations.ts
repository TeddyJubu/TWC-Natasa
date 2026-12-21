// A gift: Stripe's page, which the card opens itself (a form redirected there would meet `form-action 'self'`).
import { useMutation } from "@tanstack/react-query";
import { donationCheckoutFn } from "./fns";

export const donationCheckoutMutation = () => ({
  mutationFn: (amount: number): Promise<{ url: string }> => donationCheckoutFn({ data: { amount } }),
});

export const useDonationCheckout = () => useMutation(donationCheckoutMutation());
