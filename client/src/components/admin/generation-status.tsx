import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/hooks/useTranslation";

export function GenerationStatus({ failed }: { failed: boolean }) {
  const { t } = useTranslation();
  return <Badge variant={failed ? "destructive" : "success"}>{t(failed ? "Failed" : "Success")}</Badge>;
}
