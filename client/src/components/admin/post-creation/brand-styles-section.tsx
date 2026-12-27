import { Badge } from "@/components/ui/badge";
import { CollapsibleItem, CollapsibleList } from "@/components/ui/collapsible-list";
import { SettingsSection } from "@/components/ui/settings-panel";
import { useCatalogList, type SetCatalog } from "@/hooks/admin/use-catalog-list";
import { useTranslation } from "@/hooks/useTranslation";
import { EMPTY_ART_DIRECTION, MAX_FEATURED_POST_MOODS_PER_STYLE, type StyleCatalog } from "@shared/schema";
import { TextSetting } from "../text-setting";
import { AddItem, ArtDirectionFields, ItemGroup, RemoveItem } from "./catalog-parts";

export function BrandStylesSection({ catalog, setCatalog }: { catalog: StyleCatalog; setCatalog: SetCatalog }) {
  const { t } = useTranslation();
  const styles = useCatalogList("styles", catalog, setCatalog);
  const moods = useCatalogList("post_moods", catalog, setCatalog);
  const unlink = (styleId: string, moodId?: string) => moods.change(list => list.map(mood =>
    moodId && mood.id !== moodId ? mood : { ...mood, style_ids: mood.style_ids.filter(id => id !== styleId) }));

  return (
    <SettingsSection title={t("Brand Styles")} description={t("Visual styles users choose for their brand.")}
      badge={<AddItem label="Add Style" title="Add Brand Style" description="Create a new visual style option for brands." createLabel="Create Style"
        fields={[
          { name: "label", label: "Style Name", placeholder: "e.g. Business" },
          { name: "description", label: "Description", placeholder: "e.g. Professional, trusted, polished" },
        ]}
        onCreate={({ label, description }) => {
          const id = styles.newId(label);
          if (!id) return false;
          styles.change(list => [...list, { id, label: label.trim(), description: description.trim(), art_direction: EMPTY_ART_DIRECTION }]);
          return true;
        }} />}>
      <CollapsibleList>
        {styles.items.map(style => {
          const linked = moods.items.filter(mood => mood.style_ids.includes(style.id));
          const featured = linked.slice(0, MAX_FEATURED_POST_MOODS_PER_STYLE);
          const extra = linked.slice(MAX_FEATURED_POST_MOODS_PER_STYLE);
          return (
            <CollapsibleItem key={style.id} value={style.id} title={style.label}
              detail={`${style.id} · ${featured.length}/${MAX_FEATURED_POST_MOODS_PER_STYLE} ${t("Featured Moods")}`}
              actions={<RemoveItem label={style.label} testId={`remove-style-${style.id}`}
                onClick={() => { if (styles.remove(style.id)) unlink(style.id); }} />}>
              <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
                <TextSetting label={t("Style Name")} value={style.label} onChange={label => styles.update(style.id, { label })} />
                <TextSetting label={t("Description")} value={style.description} onChange={description => styles.update(style.id, { description })} />
              </div>
              <ArtDirectionFields value={style.art_direction} onChange={art_direction => styles.update(style.id, { art_direction })} />
              <ItemGroup title={t("Featured Moods")} description={t("Moods shown first when this style is used. The others stay under Others. Link them in Post Moods below.")}>
                {featured.length > 0 ? (
                  <ul className="flex flex-wrap gap-2">
                    {featured.map(mood => (
                      <li key={mood.id} className="flex items-center gap-1 rounded-full border py-0.5 pl-3.5 pr-1 text-sm">
                        {mood.label}
                        <RemoveItem label={mood.label} testId={`unlink-mood-${style.id}-${mood.id}`} onClick={() => unlink(style.id, mood.id)} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">{t("No linked moods yet. Add up to 4 featured moods to this style.")}</p>}
                {extra.length > 0 && (
                  <div className="space-y-2 text-sm text-warning">
                    <p>{t("This style still has extra linked moods beyond the featured limit. They should be trimmed back to")} {MAX_FEATURED_POST_MOODS_PER_STYLE}.</p>
                    <div className="flex flex-wrap gap-1.5">{extra.map(mood => <Badge key={mood.id} variant="outline">{mood.label}</Badge>)}</div>
                  </div>
                )}
              </ItemGroup>
            </CollapsibleItem>
          );
        })}
      </CollapsibleList>
    </SettingsSection>
  );
}
