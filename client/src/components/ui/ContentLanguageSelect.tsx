import { FormField } from "@/components/ui/form-field";
import { LanguageFlagIcon } from "@/components/ui/LanguageFlagIcon";
import { OptionSelect } from "@/components/ui/option-select";
import { useTranslation } from "@/hooks/useTranslation";
import { SUPPORTED_LANGUAGES, LANGUAGE_NAMES, type SupportedLanguage } from "@shared/schema";

export function ContentLanguageSelect({ id = "content-language", value, onChange, label = "Content Language", disabled }: {
  id?: string;
  value: SupportedLanguage;
  onChange: (value: SupportedLanguage) => void;
  /** An empty label leaves only the dropdown. */
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const select = (
    <OptionSelect id={id} label={label ? undefined : t("Content Language")} value={value} onChange={onChange} disabled={disabled} testId="content-language-select"
      options={SUPPORTED_LANGUAGES.map(language => ({
        value: language,
        label: (
          <span className="flex items-center gap-2">
            <LanguageFlagIcon language={language} className="size-4 shrink-0" />{LANGUAGE_NAMES[language]}
          </span>
        ),
      }))} />
  );
  return label ? <FormField label={t(label)} htmlFor={id}>{select}</FormField> : select;
}
