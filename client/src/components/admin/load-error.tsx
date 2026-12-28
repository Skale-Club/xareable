import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useTranslation } from "@/hooks/useTranslation";

export function LoadError({ title, error }: { title: string; error?: Error | null }) {
  const { t } = useTranslation();
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{error?.message || t("The server rejected the request.")}</AlertDescription>
    </Alert>
  );
}
