import { useState } from "react";
import { ArrowDown, ArrowUp, RectangleHorizontal, RectangleVertical, Square } from "lucide-react";
import { SegmentedControl } from "@/components/ui/choice";
import { CollapsibleItem, CollapsibleList } from "@/components/ui/collapsible-list";
import { FormField } from "@/components/ui/form-field";
import { IconAction } from "@/components/ui/icon-action";
import { SettingsSection } from "@/components/ui/settings-panel";
import { useToast } from "@/hooks/use-toast";
import { useCatalogList, type SetCatalog } from "@/hooks/admin/use-catalog-list";
import { useTranslation } from "@/hooks/useTranslation";
import type { StyleCatalog } from "@shared/schema";
import { TextSetting } from "../text-setting";
import { AddItem, RemoveItem } from "./catalog-parts";

const icons = [
  { value: "Square", label: "Square", icon: Square },
  { value: "RectangleVertical", label: "Vertical", icon: RectangleVertical },
  { value: "RectangleHorizontal", label: "Horizontal", icon: RectangleHorizontal },
] as const;

function IconField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <FormField label={t("Icon")}>
      <SegmentedControl<string> label={t("Icon")} value={value} onChange={onChange} options={icons.map(option => ({ ...option, label: t(option.label) }))} />
    </FormField>
  );
}

export function FormatsSection({ catalog, setCatalog, kind }: { catalog: StyleCatalog; setCatalog: SetCatalog; kind: "post_formats" | "video_formats" }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [newIcon, setNewIcon] = useState("Square");
  const formats = useCatalogList(kind, catalog, setCatalog);
  const isVideo = kind === "video_formats";

  const move = (index: number, step: -1 | 1) => formats.change(list => {
    const next = [...list];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    return next;
  });

  return (
    <SettingsSection title={t(isVideo ? "Video Formats" : "Image Formats")}
      description={t(isVideo ? "Manage available aspect ratios for video posts." : "Manage available aspect ratios for image posts.")}
      badge={<AddItem label="Add Format" title="Add Post Format" description="Create a new format for the post creator." createLabel="Create Format"
        fields={[
          { name: "label", label: "Label", placeholder: "e.g. Square" },
          { name: "value", label: "Value / Aspect Ratio", placeholder: "e.g. 1:1, 16:9, 1200:628" },
          { name: "subtitle", label: "Subtitle (Optional)", placeholder: "e.g. Instagram Post" },
        ]}
        onCreate={({ label, value, subtitle }) => {
          if (!value.trim()) {
            toast({ title: t("Label and Value are required"), variant: "destructive" });
            return false;
          }
          const id = formats.newId(label);
          if (!id) return false;
          formats.change(list => [...list, { id, label: label.trim(), value: value.trim(), subtitle: subtitle.trim(), icon: newIcon }]);
          setNewIcon("Square");
          return true;
        }}>
        <IconField value={newIcon} onChange={setNewIcon} />
      </AddItem>}>
      <CollapsibleList>
        {formats.items.map((format, index) => {
          const Icon = icons.find(option => option.value === format.icon)?.icon ?? Square;
          return (
            <CollapsibleItem key={format.id} value={format.id} title={format.label} icon={<Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />}
              detail={[format.value, format.subtitle].filter(Boolean).join(" · ")}
              actions={<>
                <IconAction icon={ArrowUp} label={t("Move up")} disabled={index === 0} onClick={() => move(index, -1)} />
                <IconAction icon={ArrowDown} label={t("Move down")} disabled={index === formats.items.length - 1} onClick={() => move(index, 1)} />
                <RemoveItem label={format.label} testId={`remove-format-${format.id}`} onClick={() => formats.remove(format.id)} />
              </>}>
              <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
                <TextSetting label={t("Label")} value={format.label} onChange={label => formats.update(format.id, { label })} />
                <TextSetting label={t("Value / Ratio")} value={format.value} onChange={value => formats.update(format.id, { value })} />
                <TextSetting label={t("Subtitle")} value={format.subtitle} onChange={subtitle => formats.update(format.id, { subtitle })} />
                <IconField value={format.icon} onChange={icon => formats.update(format.id, { icon })} />
              </div>
            </CollapsibleItem>
          );
        })}
      </CollapsibleList>
    </SettingsSection>
  );
}
