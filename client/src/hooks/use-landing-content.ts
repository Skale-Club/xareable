import { useQuery } from "@tanstack/react-query";
import { useAppSettings } from "@/lib/app-settings";
import type { LandingContent } from "@shared/schema";

/** Texts and pictures of the public site, plus whether they are still on the way. */
export function useLandingContent() {
  const { settings, loading: settingsLoading } = useAppSettings();
  const { data: content, isPending, isFetching } = useQuery<LandingContent>({
    queryKey: ["/api/landing/content"],
    queryFn: () => fetch("/api/landing/content").then(res => res.json()),
  });
  return { content, settings, loading: (settingsLoading && !settings) || (!content && (isPending || isFetching)) };
}
