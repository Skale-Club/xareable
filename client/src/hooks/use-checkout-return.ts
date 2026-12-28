import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { checkoutRequest, checkoutResponse } from "@shared/checkout";
import { apiRequest, queryClient } from "@/lib/queryClient";

export function useCheckoutReturn() {
  const [params] = useState(() => new URLSearchParams(location.search));
  const [dismissed, setDismissed] = useState(false);
  const returned = params.get("success") === "1";
  const canceled = params.get("canceled") === "1";
  const request = checkoutRequest.safeParse({ sessionId: params.get("session_id") });
  const enabled = returned && request.success && !dismissed;
  const query = useQuery({
    queryKey: ["checkout-status", params.get("session_id")],
    enabled,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: q => q.state.data === "pending" && q.state.dataUpdateCount < 6 ? 5000 : false,
    queryFn: async () => {
      const response = await apiRequest("POST", "/api/billing/checkout-status", request.data);
      return checkoutResponse.parse(await response.json()).status;
    },
  });
  const status = dismissed ? null : returned ? (!request.success || query.isError ? "unknown" : query.data ?? "pending")
    : canceled ? "canceled" : null;
  useEffect(() => {
    if (!returned && !canceled) return;
    if (status === "pending" || status === "unknown") return;
    const url = new URL(location.href);
    for (const field of ["success", "session_id", "canceled"]) url.searchParams.delete(field);
    history.replaceState(history.state, "", url);
    if (status === "confirmed") {
      void queryClient.invalidateQueries({ predicate: ({ queryKey }) => /^\/api\/(billing\/|credits)/.test(String(queryKey[0])) });
    }
  }, [status, canceled, returned]);
  return { status, busy: query.isFetching, retry: enabled ? query.refetch : null, dismiss: () => setDismissed(true) };
}
