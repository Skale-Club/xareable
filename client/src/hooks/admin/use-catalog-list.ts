import type { Dispatch, SetStateAction } from "react";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "@/hooks/useTranslation";
import { slugifyCatalogId } from "@/lib/admin";
import { DEFAULT_STYLE_CATALOG, type StyleCatalog } from "@shared/schema";

export type SetCatalog = Dispatch<SetStateAction<StyleCatalog>>;
type ListKey = "styles" | "post_moods" | "text_styles" | "post_formats" | "video_formats" | "sceneries";
type Item<Key extends ListKey> = NonNullable<StyleCatalog[Key]>[number];

/** Reads and edits one list of the post catalog. Nothing reaches the server before the page is saved. */
export function useCatalogList<Key extends ListKey>(key: Key, catalog: StyleCatalog, setCatalog: SetCatalog) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const read = (source: StyleCatalog) => {
    const saved = source[key] as Item<Key>[] | undefined;
    return saved?.length || key === "sceneries" ? saved ?? [] : (DEFAULT_STYLE_CATALOG[key] ?? []) as Item<Key>[];
  };
  const change = (update: (items: Item<Key>[]) => Item<Key>[]) => setCatalog(current => ({ ...current, [key]: update(read(current)) }));
  const items = read(catalog);

  return {
    items,
    change,
    update: (id: string, patch: Partial<Item<Key>>) => change(list => list.map(item => item.id === id ? { ...item, ...patch } : item)),
    /** An id that no other item uses, or null after telling the person what is wrong with the name. */
    newId(name: string) {
      const base = slugifyCatalogId(name);
      if (!base) {
        toast({ title: t(name.trim() ? "This name cannot be used" : "A name is required"), variant: "destructive" });
        return null;
      }
      let id = base;
      for (let suffix = 2; items.some(item => item.id === id); suffix += 1) id = `${base}-${suffix}`;
      return id;
    },
    remove(id: string) {
      if (key !== "sceneries" && items.length <= 1) {
        toast({ title: t("Keep at least one item in this list"), variant: "destructive" });
        return false;
      }
      change(list => list.filter(item => item.id !== id));
      return true;
    },
  };
}
