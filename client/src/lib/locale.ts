import type { SupportedLanguage } from "@shared/schema";

const locales: Record<SupportedLanguage, string> = { en: "en-US", pt: "pt-BR", es: "es-ES" };

/** Locale for dates and numbers in the interface language. */
export function dateLocale(language: SupportedLanguage) {
  return locales[language];
}
