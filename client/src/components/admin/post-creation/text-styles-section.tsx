import { CollapsibleItem, CollapsibleList } from "@/components/ui/collapsible-list";
import { FormField } from "@/components/ui/form-field";
import { ListInput } from "@/components/ui/list-input";
import { SettingsSection } from "@/components/ui/settings-panel";
import { useCatalogList, type SetCatalog } from "@/hooks/admin/use-catalog-list";
import { useTranslation } from "@/hooks/useTranslation";
import type { StyleCatalog } from "@shared/schema";
import { TextSetting } from "../text-setting";
import { AddItem, ItemGroup, RemoveItem } from "./catalog-parts";

const hints = [
  { field: "typography", label: "Typography Hint" },
  { field: "layout", label: "Layout Hint" },
  { field: "emphasis", label: "Emphasis Hint" },
] as const;

export function TextStylesSection({ catalog, setCatalog }: { catalog: StyleCatalog; setCatalog: SetCatalog }) {
  const { t } = useTranslation();
  const styles = useCatalogList("text_styles", catalog, setCatalog);

  return (
    <SettingsSection title={t("Font Styles")} description={t("Manage the font directions available in post creation and editing.")}
      badge={<AddItem label="Add Font Style" title="Add Font Style" description="Create a new font style option for post creation and editing." createLabel="Create Font Style"
        fields={[
          { name: "label", label: "Style Name", placeholder: "e.g. Bold Offer" },
          { name: "font", label: "Font Family", placeholder: "e.g. Impact, Arial Black, sans-serif", initial: "var(--font-sans)" },
          { name: "description", label: "Description", placeholder: "e.g. Strong promo styling with high contrast" },
          { name: "sample", label: "Preview Text", placeholder: "e.g. BOLD OFFER" },
        ]}
        onCreate={({ label, font, description, sample }) => {
          const id = styles.newId(label);
          if (!id) return false;
          styles.change(list => [...list, {
            id,
            label: label.trim(),
            description: description.trim(),
            categories: [],
            preview: { font_family: font.trim() || "var(--font-sans)", sample_text: sample.trim() || label.trim(), use_case: "" },
            prompt_hints: { typography: "", layout: "", emphasis: "", avoid: [] },
          }]);
          return true;
        }} />}>
      <CollapsibleList>
        {styles.items.map(style => {
          const preview = (patch: Partial<typeof style.preview>) => styles.update(style.id, { preview: { ...style.preview, ...patch } });
          const prompt = (patch: Partial<typeof style.prompt_hints>) => styles.update(style.id, { prompt_hints: { ...style.prompt_hints, ...patch } });
          return (
            <CollapsibleItem key={style.id} value={style.id} title={style.label} detail={style.description || style.id}
              aside={<span aria-hidden="true" className="hidden max-w-[45%] truncate text-lg sm:block" style={{ fontFamily: style.preview.font_family }}>
                {style.preview.sample_text || style.label}
              </span>}
              actions={<RemoveItem label={style.label} testId={`remove-text-style-${style.id}`} onClick={() => styles.remove(style.id)} />}>
              <p className="overflow-hidden break-words rounded-xl bg-muted/40 px-6 py-8 text-center text-3xl leading-tight sm:text-4xl"
                style={{ fontFamily: style.preview.font_family }}>{style.preview.sample_text || t("Preview Text")}</p>
              <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
                <TextSetting label={t("Style Name")} value={style.label} onChange={label => styles.update(style.id, { label })} />
                <TextSetting label={t("Font Family")} value={style.preview.font_family} onChange={font_family => preview({ font_family })} />
                <TextSetting label={t("Description")} value={style.description} onChange={description => styles.update(style.id, { description })} />
                <TextSetting label={t("Preview Text")} value={style.preview.sample_text} onChange={sample_text => preview({ sample_text })} />
                <TextSetting label={t("Use Case")} value={style.preview.use_case} onChange={use_case => preview({ use_case })} />
                <FormField label={t("Tags")}>
                  <ListInput rows={1} aria-label={t("Tags")} value={style.categories} placeholder={t("e.g. promo, food, luxury")}
                    onChange={categories => styles.update(style.id, { categories })} />
                </FormField>
              </div>
              <ItemGroup title={t("AI Generation Guidelines")}>
                <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
                  {hints.map(({ field, label }) => (
                    <TextSetting key={field} label={t(label)} rows={3} value={style.prompt_hints[field]} onChange={text => prompt({ [field]: text })} />
                  ))}
                  <FormField label={t("Avoid Terms")}>
                    <ListInput rows={3} aria-label={t("Avoid Terms")} value={style.prompt_hints.avoid} placeholder={t("e.g. tiny text, weak contrast")}
                      onChange={avoid => prompt({ avoid })} />
                  </FormField>
                </div>
              </ItemGroup>
            </CollapsibleItem>
          );
        })}
      </CollapsibleList>
    </SettingsSection>
  );
}
