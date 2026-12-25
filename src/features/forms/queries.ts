// Custom forms on the client: the admin's answers list, open/close, create/edit and CSV (requireAdmin on the
// server), and the public POST.
import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { postOnce } from "@/app/api";
import { adminFormResponsesFn, deleteAdminFormFn, formResponsesCsvFn, openFormFn, saveAdminFormFn, setFormOpenFn } from "./fns";
import type { AdminForm } from "./forms.server";
import { isFormChanged, untouched, type CreateFormInput, type FormFields, type FormPatch } from "./patch";
import type { Answers } from "./schema";

export type { AdminForm, AdminFormResponse, PublicForm } from "./forms.server";
export type { CreateFormInput, FormPatch };

/** The form as it is now, for a page whose answers it refused. */
export const readPublicForm = (slug: string) => openFormFn({ data: { slug } });

/** Every form with its answer count and newest answers. */
export const adminFormResponsesQuery = queryOptions({ queryKey: ["admin", "form-responses"], queryFn: () => adminFormResponsesFn() });

/** After a write: the list, and the admin's Home, which counts the forms and who answered them. */
const refreshForms = (qc: QueryClient) => Promise.all([["admin", "form-responses"], ["admin", "home"]].map((queryKey) => qc.invalidateQueries({ queryKey })));

export type FormOpenInput = { id: string; /** Left out: only the message is saved. */ open?: boolean; message?: string };

export function useSetFormOpen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: FormOpenInput) => setFormOpenFn({ data }),
    onSuccess: () => refreshForms(qc),
  });
}

export function useCreateAdminForm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateFormInput) => saveAdminFormFn({ data }),
    onSuccess: () => refreshForms(qc),
  });
}

export type FormChange = { base: AdminForm; patch: FormPatch };

/**
 * Saves `patch` over a form as this admin last saw it (`base`), sending only those fields and that version. If the
 * form has moved on since (another tab, another admin, the assistant), the server refuses the version; then the
 * latest form is read, and the save goes again only if none of the fields in `patch` changed in between, so it can
 * undo nobody's work. If one did, the refusal stands (FORM_CHANGED) and the list holds the latest form.
 */
export function useSaveAdminForm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ base, patch }: FormChange) => {
      const fields = Object.keys(patch) as (keyof FormFields)[];
      let version = base.version;
      for (let again = 0; ; again++) {
        try {
          return await saveAdminFormFn({ data: { ...patch, id: base.id, expected_version: version } });
        } catch (error) {
          if (!isFormChanged(error) || again === 2) throw error;
          const latest = (await qc.fetchQuery({ ...adminFormResponsesQuery, staleTime: 0 })).find((f) => f.id === base.id);
          if (!latest || !untouched(base, latest, fields)) throw error;
          version = latest.version;
        }
      }
    },
    onSuccess: () => refreshForms(qc),
  });
}

export function useDeleteAdminForm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteAdminFormFn({ data: { id } }),
    onSuccess: () => refreshForms(qc),
  });
}

/** Fetches one form's CSV (requireAdmin on the server) and saves it through a temporary blob link. */
export async function downloadFormCsv(id: string): Promise<void> {
  const { filename, csv } = await formResponsesCsvFn({ data: { id } });
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export const useDownloadFormCsv = () => useMutation({ mutationFn: downloadFormCsv });

export type FormSubmission = { answers: Answers; honeypot: string; version: number };
export const sendFormAnswers = (slug: string, input: FormSubmission) => postOnce<void>(`/api/forms/${slug}`, input);
