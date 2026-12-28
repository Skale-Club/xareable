import { useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { apiRequest, queryClient } from "@/lib/queryClient";

type AdminRequest = [method: "POST" | "PATCH" | "PUT" | "DELETE", url: string, body?: unknown];

/** Sends an admin change, refreshes the lists it affects and tells the person the result. */
export function useAdminMutation<Input = void, Result = unknown>({ request, refresh = [], success, failure = "Failed to update", onSuccess }: {
  request: (input: Input) => AdminRequest;
  refresh?: readonly (readonly unknown[])[];
  /** Message in English, translated here. A function can describe the result. */
  success: string | ((result: Result, input: Input) => { title: string; description?: string });
  failure?: string;
  onSuccess?: (result: Result, input: Input) => void;
}) {
  const { toast } = useToast();
  const { t } = useTranslation();
  return useMutation<Result, Error, Input>({
    mutationFn: async input => {
      const response = await apiRequest(...request(input));
      const text = await response.text();
      return (text ? JSON.parse(text) : undefined) as Result;
    },
    onSuccess: async (result, input) => {
      const results = await Promise.allSettled(refresh.map(queryKey => queryClient.invalidateQueries({ queryKey }, { throwOnError: true })));
      onSuccess?.(result, input);
      if (results.some(result => result.status === "rejected")) {
        toast({ title: t("Saved. Refresh to see the latest data."), variant: "destructive" });
        return;
      }
      toast(typeof success === "string" ? { title: t(success) } : success(result, input));
    },
    onError: error => { toast({ title: t(failure), description: error.message, variant: "destructive" }); },
  });
}
