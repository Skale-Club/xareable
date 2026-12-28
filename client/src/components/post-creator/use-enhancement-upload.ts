import React from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { useToast } from "@/hooks/use-toast";

export type EnhancementFile = {
  file: File;
  preview: string;
  base64: string;
  mimeType: string;
};

export function useEnhancementUpload(
  setEnhancementFile: React.Dispatch<React.SetStateAction<EnhancementFile | null>>,
) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const current = React.useRef<FileReader | null>(null);
  React.useEffect(() => () => current.current?.abort(), []);

  function processEnhancementFile(file: File) {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!file.size || !allowed.includes(file.type)) {
      toast({
        title: t("Invalid file type"),
        description: t("Please upload JPEG, PNG, or WEBP images only."),
        variant: "destructive",
      });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: t("File too large"),
        description: t("Your photo must be under 5 MB."),
        variant: "destructive",
      });
      return;
    }

    current.current?.abort();
    const reader = new FileReader();
    current.current = reader;
    reader.onerror = () => toast({ title: t("Could not read the file."), variant: "destructive" });
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(",")[1] ?? "";
      setEnhancementFile((prev) => {
        if (prev?.preview) URL.revokeObjectURL(prev.preview);
        return { file, preview: dataUrl, base64, mimeType: file.type };
      });
    };
    reader.readAsDataURL(file);
  }

  function clearEnhancementFile() {
    current.current?.abort();
    setEnhancementFile((prev) => {
      if (prev?.preview) URL.revokeObjectURL(prev.preview);
      return null;
    });
  }

  return {
    processEnhancementFile,
    clearEnhancementFile,
  };
}
