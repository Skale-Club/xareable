import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Image as ImageIcon, RefreshCw } from "lucide-react";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { IconAction } from "@/components/ui/icon-action";
import { MediaThumb } from "@/components/ui/media-thumb";
import { OptionSelect } from "@/components/ui/option-select";
import { PageHeader } from "@/components/ui/page";
import { Pager } from "@/components/ui/pager";
import { SearchField } from "@/components/ui/search-field";
import { LoadingState } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useTranslation } from "@/hooks/useTranslation";
import { adminFetch, formatTokens } from "@/lib/admin";
import { dateLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { GenerationStatus } from "./generation-status";
import { LoadError } from "./load-error";

export interface GenerationRecord {
  id: string;
  user_id: string;
  user_email: string;
  created_at: string;
  original_prompt: string | null;
  content_type: "image" | "video";
  status: "completed" | "failed";
  error_message: string | null;
  image_url: string | null;
  thumbnail_url: string | null;
  tokens_total: number | null;
}

export interface GenerationsResponse {
  generations: GenerationRecord[];
  pagination: { page: number; limit: number; total: number; totalPages: number; hasMore: boolean };
}

export type GenerationStatusFilter = "all" | "completed" | "failed";
export type GenerationTypeFilter = "all" | "image" | "video";

export function generationsUrl({ page = 1, limit = 20, status = "all", type = "all", search = "" }: {
  page?: number;
  limit?: number;
  status?: GenerationStatusFilter;
  type?: GenerationTypeFilter;
  search?: string;
}) {
  return `/api/admin/generations?${new URLSearchParams({ page: String(page), limit: String(limit), status, content_type: type, search })}`;
}

/** Status and type filters, shared with the dashboard. */
export function GenerationFilters({ status, onStatus, type, onType }: {
  status: GenerationStatusFilter;
  onStatus: (status: GenerationStatusFilter) => void;
  type: GenerationTypeFilter;
  onType: (type: GenerationTypeFilter) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap gap-2">
      <OptionSelect value={status} onChange={onStatus} label={t("Status")} className="w-auto min-w-36 gap-2" options={[
        { value: "all", label: t("All Status") }, { value: "completed", label: t("Success") }, { value: "failed", label: t("Failed") },
      ]} />
      <OptionSelect value={type} onChange={onType} label={t("Type")} className="w-auto min-w-36 gap-2" options={[
        { value: "all", label: t("All Types") }, { value: "image", label: t("Image") }, { value: "video", label: t("Video") },
      ]} />
    </div>
  );
}

/** The last 100 attempts, oldest to newest, one bar each. */
function RecentHealth({ records }: { records: readonly GenerationRecord[] }) {
  const { t, language } = useTranslation();
  const failed = records.filter(record => record.status === "failed");
  const time = (record: GenerationRecord) => new Date(record.created_at).toLocaleString(dateLocale(language));
  return (
    <Card className="space-y-3 p-5">
      <div aria-hidden="true" className="flex h-8 items-stretch gap-px sm:gap-0.5">
        {[...records].reverse().map(record => (
          <span key={`${record.status}-${record.id}`} title={`${time(record)} · ${record.user_email}${record.error_message ? ` · ${record.error_message}` : ""}`}
            className={cn("min-w-0 max-w-3 flex-1 rounded-full", record.status === "failed" ? "bg-destructive" : "bg-success/70")} />
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        {t("Last attempts")}: <span className="text-foreground">{records.length}</span> · {t("Failed")}: <span className={cn("text-foreground", failed.length > 0 && "text-destructive")}>{failed.length}</span>
        {" · "}{failed[0] ? `${t("Last error")}: ${time(failed[0])}` : t("No recent errors")}
      </p>
    </Card>
  );
}

export function GenerationsTab() {
  const { t, language } = useTranslation();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<GenerationStatusFilter>("all");
  const [type, setType] = useState<GenerationTypeFilter>("all");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (typed === search) return;
    const timer = setTimeout(() => { setSearch(typed); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [typed, search]);

  const live = { staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: true } as const;
  const list = useQuery<GenerationsResponse>({
    queryKey: ["/api/admin/generations", page, status, type, search],
    queryFn: () => adminFetch(generationsUrl({ page, status, type, search })),
    placeholderData: keepPreviousData,
    ...live,
  });
  const timeline = useQuery<GenerationsResponse>({
    queryKey: ["/api/admin/generations", "timeline", 100],
    queryFn: () => adminFetch(generationsUrl({ limit: 100 })),
    refetchInterval: 15_000,
    ...live,
  });
  const records = list.data?.generations ?? [];
  const pagination = list.data?.pagination;
  const refreshing = list.isFetching || timeline.isFetching;

  return (
    <>
      <PageHeader title={t("Generations")} description={t("View all generation attempts across the platform.")}
        actions={<IconAction icon={RefreshCw} label={t("Refresh")} variant="outline" className={cn("h-10 w-10", refreshing && "[&_svg]:animate-spin")}
          disabled={refreshing} onClick={() => { void list.refetch(); void timeline.refetch(); }} />} />
      {Boolean(timeline.data?.generations.length) && <RecentHealth records={timeline.data!.generations} />}
      <div className="flex flex-wrap items-center gap-3">
        <SearchField value={typed} onChange={event => setTyped(event.target.value)} placeholder={t("Search by email or prompt...")} />
        <GenerationFilters status={status} type={type} onStatus={next => { setStatus(next); setPage(1); }} onType={next => { setType(next); setPage(1); }} />
        {pagination && pagination.total > 0 && <p className="text-sm text-muted-foreground">{pagination.total} {t("results")}</p>}
      </div>
      {list.isLoading ? <LoadingState />
        : list.isError ? <LoadError title={t("Failed to load generations.")} error={list.error} />
        : !records.length ? <EmptyState icon={ImageIcon} title={t("No generations found.")} />
        : (
          <Card className="overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Post")}</TableHead>
                  <TableHead>{t("Status")}</TableHead>
                  <TableHead>{t("User")}</TableHead>
                  <TableHead>{t("Type")}</TableHead>
                  <TableHead className="text-right">{t("Tokens")}</TableHead>
                  <TableHead>{t("Date")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map(record => (
                  <TableRow key={`${record.status}-${record.id}`}>
                    <TableCell className="min-w-80 max-w-xl">
                      <div className="flex items-center gap-3">
                        <MediaThumb images={record.content_type === "video" ? [record.thumbnail_url] : [record.thumbnail_url, record.image_url]}
                          videoUrl={record.content_type === "video" ? record.image_url : null} />
                        <div className="min-w-0">
                          <p className="line-clamp-2 break-words" title={record.original_prompt ?? undefined}>{record.original_prompt || t("No prompt")}</p>
                          {record.error_message && <p className="mt-0.5 line-clamp-2 break-words text-xs text-destructive">{record.error_message}</p>}
                          <p className="mt-0.5 font-mono text-xs text-muted-foreground" title={record.id}>{record.id.slice(0, 8)}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell><GenerationStatus failed={record.status === "failed"} /></TableCell>
                    <TableCell className="max-w-52 truncate" title={record.user_email}>{record.user_email}</TableCell>
                    <TableCell className="text-muted-foreground">{t(record.content_type === "video" ? "Video" : "Image")}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{record.tokens_total == null ? "—" : formatTokens(record.tokens_total)}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(record.created_at).toLocaleString(dateLocale(language))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
      {pagination && <Pager page={page} totalPages={pagination.totalPages} onPage={setPage} disabled={list.isFetching} />}
    </>
  );
}
