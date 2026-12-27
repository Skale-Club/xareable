import { GeneratingLoader } from "@/components/ui/generating-loader";
import { useTranslation } from "@/hooks/useTranslation";

export function QuickRemakeGeneratingState({ progress, message }: { progress: number; message: string }) {
  const { t } = useTranslation();
  return <GeneratingLoader title={t("Creating Your Post")} message={message ? t(message) : ""} progress={progress} />;
}
