import { Choice } from "@/components/ui/choice";
import { CollapsibleItem, CollapsibleList } from "@/components/ui/collapsible-list";
import { SettingsSection } from "@/components/ui/settings-panel";
import { useCatalogList, type SetCatalog } from "@/hooks/admin/use-catalog-list";
import { useTranslation } from "@/hooks/useTranslation";
import { EMPTY_ART_DIRECTION, MAX_FEATURED_POST_MOODS_PER_STYLE, type StyleCatalog } from "@shared/schema";
import { TextSetting } from "../text-setting";
import { AddItem, ArtDirectionFields, ItemGroup, RemoveItem } from "./catalog-parts";

export function PostMoodsSection({ catalog, setCatalog }: { catalog: StyleCatalog; setCatalog: SetCatalog }) {
  const { t } = useTranslation();
  const moods = useCatalogList("post_moods", catalog, setCatalog);
  const linkedCount = (styleId: string) => moods.items.filter(mood => mood.style_ids.includes(styleId)).length;

  return (
    <SettingsSection title={t("Post Moods")} description={t("Moods that depend on the assigned styles.")}
      badge={<AddItem label="Add Mood" title="Add Post Mood" description="Create a new tone or context for AI posts." createLabel="Create Mood"
        fields={[
          { name: "label", label: "Mood Name", placeholder: "e.g. Promo" },
          { name: "description", label: "Description", placeholder: "e.g. Sales, offers, urgency" },
        ]}
        onCreate={({ label, description }) => {
          const id = moods.newId(label);
          if (!id) return false;
          moods.change(list => [...list, { id, label: label.trim(), description: description.trim(), style_ids: [], art_direction: EMPTY_ART_DIRECTION }]);
          return true;
        }} />}>
      <CollapsibleList>
        {moods.items.map(mood => (
          <CollapsibleItem key={mood.id} value={mood.id} title={mood.label} detail={`${mood.id} · ${mood.style_ids.length} ${t("Styles")}`}
            actions={<RemoveItem label={mood.label} testId={`remove-post-mood-${mood.id}`} onClick={() => moods.remove(mood.id)} />}>
            <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
              <TextSetting label={t("Mood Name")} value={mood.label} onChange={label => moods.update(mood.id, { label })} />
              <TextSetting label={t("Description")} value={mood.description} onChange={description => moods.update(mood.id, { description })} />
            </div>
            <ArtDirectionFields value={mood.art_direction} onChange={art_direction => moods.update(mood.id, { art_direction })} />
            <ItemGroup title={t("Compatible Styles")} description={`${t("Up to")} ${MAX_FEATURED_POST_MOODS_PER_STYLE} ${t("featured moods per style")}`}>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                {catalog.styles.map(style => {
                  const selected = mood.style_ids.includes(style.id);
                  const count = linkedCount(style.id);
                  return (
                    <Choice key={style.id} selected={selected} disabled={!selected && count >= MAX_FEATURED_POST_MOODS_PER_STYLE}
                      onClick={() => moods.update(mood.id, {
                        style_ids: selected ? mood.style_ids.filter(id => id !== style.id) : [...mood.style_ids, style.id],
                      })}>
                      <span className="block truncate text-sm font-medium">{style.label}</span>
                      <span className="block text-xs text-muted-foreground">
                        {Math.min(count, MAX_FEATURED_POST_MOODS_PER_STYLE)}/{MAX_FEATURED_POST_MOODS_PER_STYLE} {t("featured")}
                      </span>
                    </Choice>
                  );
                })}
              </div>
            </ItemGroup>
          </CollapsibleItem>
        ))}
      </CollapsibleList>
    </SettingsSection>
  );
}
