import { useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { IconAction } from "@/components/ui/icon-action";
import { ListInput } from "@/components/ui/list-input";
import { useTranslation } from "@/hooks/useTranslation";
import { EMPTY_ART_DIRECTION, type ArtDirection } from "@shared/schema";
import { TextSetting } from "../text-setting";

export function RemoveItem({ label, onClick, testId }: { label: string; onClick: () => void; testId: string }) {
  const { t } = useTranslation();
  return <IconAction icon={X} label={`${t("Remove")} ${label}`} onClick={onClick} data-testid={testId} />;
}

/** The "add" button of a catalog list and its small form. `onCreate` returns false to keep the form open. */
export function AddItem({ label, title, description, fields, createLabel, onCreate, children }: {
  label: string;
  title: string;
  description: string;
  fields: readonly { name: string; label: string; placeholder?: string; initial?: string }[];
  createLabel: string;
  onCreate: (values: Record<string, string>) => boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});

  function show() {
    setValues(Object.fromEntries(fields.map(field => [field.name, field.initial ?? ""])));
    setOpen(true);
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={show}><Plus aria-hidden="true" />{t(label)}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form className="space-y-field" onSubmit={event => { event.preventDefault(); if (onCreate(values)) setOpen(false); }}>
            <DialogHeader>
              <DialogTitle>{t(title)}</DialogTitle>
              <DialogDescription>{t(description)}</DialogDescription>
            </DialogHeader>
            {fields.map(field => (
              <TextSetting key={field.name} label={t(field.label)} placeholder={field.placeholder && t(field.placeholder)}
                value={values[field.name]} onChange={value => setValues(current => ({ ...current, [field.name]: value }))} />
            ))}
            {children}
            <DialogFooter><Button type="submit">{t(createLabel)}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

const artDirectionFields = [
  { field: "photography_type", label: "Photography type", hint: "Capture medium, lens and format — e.g. editorial corporate photography, 50mm prime, shallow depth of field" },
  { field: "lighting", label: "Lighting", hint: "How the scene is lit — e.g. soft diffused window light, gentle rim light, no harsh flash" },
  { field: "composition", label: "Composition", hint: "Framing and layout guidance — e.g. rule-of-thirds subject placement, generous negative space" },
  { field: "texture", label: "Texture", hint: "Surface and material feel — e.g. tactile fabric weave, matte finishes, natural imperfections" },
] as const;

/** How the pictures of a style or mood should look. */
export function ArtDirectionFields({ value, onChange }: { value: ArtDirection | undefined; onChange: (value: ArtDirection) => void }) {
  const { t } = useTranslation();
  const current = value ?? EMPTY_ART_DIRECTION;
  return (
    <ItemGroup title={t("Art Direction")}>
      <div className="grid gap-x-4 gap-y-field sm:grid-cols-2">
        {artDirectionFields.map(({ field, label, hint }) => (
          <TextSetting key={field} label={t(label)} hint={t(hint)} rows={2} value={current[field]} onChange={text => onChange({ ...current, [field]: text })} />
        ))}
      </div>
      <FormField label={t("Negative prompts (comma separated)")}
        hint={t("Comma-separated list of things to avoid — e.g. plastic skin, waxy texture, extra fingers")}>
        <ListInput aria-label={t("Negative prompts (comma separated)")} value={current.negative_prompts}
          onChange={negative_prompts => onChange({ ...current, negative_prompts })} />
      </FormField>
    </ItemGroup>
  );
}

/** A named group inside an open item. */
export function ItemGroup({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="!mt-group space-y-field">
      <div>
        <h3 className="font-semibold">{title}</h3>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}
