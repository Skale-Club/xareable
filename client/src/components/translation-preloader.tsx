import type { SupportedLanguage } from "@shared/schema";
import { getStaticTranslation } from "@/lib/translations";
import { PageLoader } from "@/components/page-loader";

interface TranslationPreloaderProps {
  language: SupportedLanguage;
}

export function TranslationPreloader({ language }: TranslationPreloaderProps) {
  const label = getStaticTranslation("Translating...", language) || "Translating...";

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-background/80">
      <PageLoader
        fullscreen={false}
        label={label}
        testId="translation-preloader"
      />
    </div>
  );
}
