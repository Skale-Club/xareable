import { FormField } from "@/components/ui/form-field";
import { OptionSelect } from "@/components/ui/option-select";
import { SettingsSection } from "@/components/ui/settings-panel";
import type { SetCatalog } from "@/hooks/admin/use-catalog-list";
import { useTranslation } from "@/hooks/useTranslation";
import type { AIModels, StyleCatalog } from "@shared/schema";

const defaults: AIModels = {
  image_generation: "gemini-3.1-flash-image-preview",
  text_generation: "gemini-2.5-flash",
  audio_transcription: "gemini-2.5-flash",
  video_generation: "veo-3.1-generate-preview",
  planning: "gemini-2.5-pro",
  critic: "gemini-2.5-flash",
};

const names: Record<string, string> = {
  "gemini-2.5-pro": "Gemini 2.5 Pro",
  "gemini-2.5-flash": "Gemini 2.5 Flash",
  "gemini-3.1-flash": "Gemini 3.1 Flash",
  "gemini-3.5-flash": "Gemini 3.5 Flash",
  "gemini-3.1-pro-preview": "Gemini 3.1 Pro Preview",
  "gemini-3.1-flash-image-preview": "Gemini 3.1 Flash Image",
  "gemini-2.5-flash-image": "Gemini 2.5 Flash Image",
  "imagen-3": "Imagen 3 (Vertex AI)",
  "veo-3.1-generate-preview": "Veo 3.1 Generate Preview",
  "veo-3.1-fast-generate-preview": "Veo 3.1 Fast Generate Preview",
  "veo-2": "Veo 2",
};

const tasks: { field: keyof AIModels; label: string; hint: string; models: readonly string[] }[] = [
  {
    field: "planning", label: "Planning (Art Director)",
    models: ["gemini-2.5-pro", "gemini-3.1-pro-preview", "gemini-3.5-flash", "gemini-2.5-flash"],
    hint: "Used ONLY for the single-image art-director planning call. Must be a model with OpenRouter structured-outputs support — an unsupported model makes every generation fail.",
  },
  {
    field: "critic", label: "Visual Critic", models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-3.1-flash"],
    hint: "Scores every generated image before compositing (composition, color harmony, text-free compliance). Must support BOTH vision input and OpenRouter structured outputs — an unsupported model disables the quality gate.",
  },
  {
    field: "image_generation", label: "Image Generation", models: ["gemini-3.1-flash-image-preview", "gemini-2.5-flash-image", "imagen-3"],
    hint: "Used for generating post images and editing images. Routed via OpenRouter (rollback: admin AI Gateway routing).",
  },
  {
    field: "text_generation", label: "Text Generation & Prompts", models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-3.1-flash"],
    hint: "Used for expanding user prompts, writing captions, and generating ideas.",
  },
  {
    field: "audio_transcription", label: "Audio Transcription", models: ["gemini-2.5-flash", "gemini-2.5-pro"],
    hint: "Used for transcribing voice notes into text inputs.",
  },
  {
    field: "video_generation", label: "Video Generation", models: ["veo-3.1-generate-preview", "veo-3.1-fast-generate-preview", "veo-2"],
    hint: "Used for generating videos with AI. Supports text-to-video and image-to-video.",
  },
];

export function AIModelsSection({ catalog, setCatalog }: { catalog: StyleCatalog; setCatalog: SetCatalog }) {
  const { t } = useTranslation();
  const models = catalog.ai_models ?? defaults;
  return (
    <SettingsSection title={t("AI Models")} description={t("Select which AI models handle specific tasks across the platform.")}
      className="grid gap-x-4 gap-y-field space-y-0 md:grid-cols-2">
      {tasks.map(({ field, label, hint, models: options }) => (
        <FormField key={field} label={t(label)} htmlFor={`model-${field}`} hint={t(hint)}>
          <OptionSelect id={`model-${field}`} value={models[field]} placeholder={t("Select a model")}
            options={options.map(value => ({ value, label: names[value] }))}
            onChange={value => setCatalog(current => ({ ...current, ai_models: { ...models, [field]: value } }))} />
        </FormField>
      ))}
    </SettingsSection>
  );
}
