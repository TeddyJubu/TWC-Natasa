import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  adminWeeksFn, answerWeeklyFn, profileWeeklyFn, removeWeeklyAnswerFn, removeWeeklyQuestionFn, setWeeklyEmailFn, setWeeklyQuestionFn,
  weeklyEmailFn, weeklyQuestionFn,
} from "./fns";
import type { AdminWeeks, ProfileWeeklyAnswer, SetWeeklyInput, WeeklyEmailSetting, WeeklyQuestion } from "./weekly";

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

/** Her Monday email setting (the /account card's checkbox). */
export const weeklyEmailQuery = queryOptions({
  queryKey: ["weekly", "email"],
  queryFn: (): Promise<WeeklyEmailSetting> => weeklyEmailFn(),
});

/** Switches her Monday email; the server's answer is the setting. */
export function useSetWeeklyEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => setWeeklyEmailFn({ data: { on } }),
    onSuccess: (s) => {
      qc.setQueryData(weeklyEmailQuery.queryKey, s);
      // Ticking it can clear her Community "No email" on Account → Notifications.
      void qc.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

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
    // Removed already (by another admin): show the answers and counts as they now stand.
    onError: () => qc.invalidateQueries({ queryKey: ["weekly"] }),
  });
}

function useAdminWeeksChange<I>(fn: (input: I) => Promise<AdminWeeks>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // The server's answer is the list; this week's question (the admin's Home has it too) and the profiles' answers may have changed.
    onSuccess: (weeks) => {
      qc.setQueryData(adminWeeksQuery.queryKey, weeks);
      return Promise.all([weeklyQuestionQuery.queryKey, ["weekly", "profile"], ["admin", "home"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
    // Refused (answered meanwhile, or removed already): every weekly read shows what now stands.
    onError: () => qc.invalidateQueries({ queryKey: ["weekly"] }),
  });
}

export const useSetWeeklyQuestion = () => useAdminWeeksChange((input: SetWeeklyInput) => setWeeklyQuestionFn({ data: input }));
export const useRemoveWeeklyQuestion = () =>
  useAdminWeeksChange((input: { week: string; answers: number }) => removeWeeklyQuestionFn({ data: { ...input, confirm: true } }));
