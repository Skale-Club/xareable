import type { SupportedLanguage } from "@shared/schema";
import { CountryFlag } from "@/components/ui/country-flag";

const COUNTRIES: Record<SupportedLanguage, string> = { en: "US", pt: "BR", es: "ES" };

export function LanguageFlagIcon({ language, className }: { language: SupportedLanguage; className?: string }) {
  return <CountryFlag code={COUNTRIES[language] ?? "US"} className={className} />;
}
