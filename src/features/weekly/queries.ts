import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  adminWeeksFn, answerWeeklyFn, profileWeeklyFn, removeWeeklyAnswerFn, removeWeeklyQuestionFn, setWeeklyQuestionFn, weeklyQuestionFn,
} from "./fns";
import type { AdminWeeks, ProfileWeeklyAnswer, SetWeeklyInput, WeeklyQuestion } from "./weekly";

export type * from "./weekly";

/** This week's question as she sees it (the feed and /account share it). */
export const weeklyQuestionQuery = queryOptions({
  queryKey: ["weekly", "question"],
  queryFn: (): Promise<WeeklyQuestion | null> => weeklyQuestionFn(),
});

/** Her answers on /members/:slug, as this reader may see them. */
export const profileWeeklyQuery = (slug: string) =>
  queryOptions({
    queryKey: ["weekly", "profile", slug],
    queryFn: (): Promise<ProfileWeeklyAnswer[]> => profileWeeklyFn({ data: { slug } }),
  });

export const adminWeeksQuery = queryOptions({
  queryKey: ["weekly", "admin"],
  queryFn: (): Promise<AdminWeeks> => adminWeeksFn(),
});

/** Answering changes this week's question and every profile's answers, so both go stale. */
export function useAnswerWeekly() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { week: string; answer: string | null; revision?: string }) => answerWeeklyFn({ data: input }),
    onSuccess: (q) => {
      qc.setQueryData(weeklyQuestionQuery.queryKey, q);
      return Promise.all([qc.invalidateQueries({ queryKey: ["weekly", "profile"] }), qc.invalidateQueries({ queryKey: ["weekly", "admin"] })]);
    },
    // A closed week or reworded question (409): the page shows the question as it now stands.
    onError: () => qc.invalidateQueries({ queryKey: weeklyQuestionQuery.queryKey }),
  });
}

export function useRemoveWeeklyAnswer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { week: string; slug: string }) => removeWeeklyAnswerFn({ data: { ...input, confirm: true } }),
    onSuccess: (q) => {
      qc.setQueryData(weeklyQuestionQuery.queryKey, q);
      return Promise.all([qc.invalidateQueries({ queryKey: ["weekly", "profile"] }), qc.invalidateQueries({ queryKey: ["weekly", "admin"] })]);
    },
    // Removed already (by another admin): show the list as it now stands.
    onError: () => qc.invalidateQueries({ queryKey: weeklyQuestionQuery.queryKey }),
  });
}

function useAdminWeeksChange<I>(fn: (input: I) => Promise<AdminWeeks>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (weeks) => {
      qc.setQueryData(adminWeeksQuery.queryKey, weeks);
      return qc.invalidateQueries({ queryKey: ["weekly"] });
    },
    // Refused because members answered meanwhile: the list shows the new counts.
    onError: () => qc.invalidateQueries({ queryKey: adminWeeksQuery.queryKey }),
  });
}

export const useSetWeeklyQuestion = () => useAdminWeeksChange((input: SetWeeklyInput) => setWeeklyQuestionFn({ data: input }));
export const useRemoveWeeklyQuestion = () =>
  useAdminWeeksChange((input: { week: string; answers: number }) => removeWeeklyQuestionFn({ data: { ...input, confirm: true } }));
