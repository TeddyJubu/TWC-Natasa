import { useMutation } from "@tanstack/react-query";
import { findNeighborhoodFn } from "./fns";
import type { PlaceAnswer } from "./place-match";

/**
 * Asks the server which neighborhood her address, ZIP code or neighborhood name points to. What she typed is the
 * mutation's variable, so it is dropped the moment nothing watches the mutation (`gcTime: 0`), never held for the
 * cache's few minutes; it is sent in the body of a POST and goes nowhere else.
 */
export const useFindNeighborhood = () =>
  useMutation({ gcTime: 0, mutationFn: (text: string): Promise<PlaceAnswer> => findNeighborhoodFn({ data: { text } }) });
